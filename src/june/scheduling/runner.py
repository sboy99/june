"""The `JobRunner`: ticks, then runs each Claimed job and records a `JobRun` for it."""

import asyncio
import time
from collections.abc import Collection
from dataclasses import dataclass, replace
from datetime import datetime
from typing import Protocol

from june.conversation import Session
from june.observability import get_logger
from june.runtime import ChatReply, LoopStop
from june.scheduling.job import ClaimedJob, JobKind
from june.scheduling.ports import JobStore, RunStore
from june.scheduling.run import (
    OUTCOME_CONSOLIDATED,
    OUTCOME_FAILED,
    OUTCOME_INTERRUPTED,
    JobRun,
)
from june.scheduling.tick import tick
from june.shared import AgentError, Clock, IdGenerator

_log = get_logger(__name__)

DEFAULT_MAX_CONCURRENT = 3
DEFAULT_POLL_SECONDS = 30.0
DEFAULT_SHUTDOWN_GRACE_SECONDS = 30.0
DEFAULT_RUN_TIMEOUT_SECONDS = 125.0
TIMEOUT_ERROR_CODE = "run_timeout"
INTERNAL_ERROR_CODE = "internal_error"


class ChatPort(Protocol):
    """What the runner needs of the Chat service."""

    async def start_session(self, user_id: str) -> Session: ...

    async def chat(self, session: Session, message: str) -> ChatReply: ...


class ConsolidationCounts(Protocol):
    """The counts a Consolidation reports."""

    @property
    def episodes_consolidated(self) -> int: ...

    @property
    def facts_stored(self) -> int: ...

    @property
    def facts_skipped(self) -> int: ...


class ConsolidationPort(Protocol):
    """What the runner needs of Consolidation."""

    async def execute(self, user_id: str) -> ConsolidationCounts: ...


class SessionDeleter(Protocol):
    """What the runner needs to delete the Sessions of pruned runs."""

    async def delete(self, session_id: str) -> None: ...


@dataclass(frozen=True)
class _At:
    """A Clock stuck at one instant, so a Tick can run for a given `now`."""

    instant: datetime

    def now(self) -> datetime:
        return self.instant


class JobRunner:
    """Runs due Jobs through the Chat service (`prompt`) or Consolidation (`consolidate`).

    A run whose Loop stop is not `answered` (budget, loop, model error, safety denial,
    `truncated`) is recorded with that stop and logged as a warning, like a `failed` run.
    Nothing is retried, and no failure stops other runs or the runner. Scheduled sessions
    are never ended, so they store no Episode and do not count toward Consolidation.
    """

    def __init__(
        self,
        *,
        chat: ChatPort,
        consolidation: ConsolidationPort,
        sessions: SessionDeleter,
        jobs: JobStore,
        runs: RunStore,
        clock: Clock,
        ids: IdGenerator,
        max_concurrent: int = DEFAULT_MAX_CONCURRENT,
        poll_seconds: float = DEFAULT_POLL_SECONDS,
        shutdown_grace_seconds: float = DEFAULT_SHUTDOWN_GRACE_SECONDS,
        run_timeout_seconds: float = DEFAULT_RUN_TIMEOUT_SECONDS,
    ) -> None:
        self._chat = chat
        self._consolidation = consolidation
        self._sessions = sessions
        self._jobs = jobs
        self._runs = runs
        self._clock = clock
        self._ids = ids
        self._max_concurrent = max_concurrent
        self._slots = asyncio.Semaphore(max_concurrent)
        self._poll_seconds = poll_seconds
        self._grace = shutdown_grace_seconds
        self._timeout = run_timeout_seconds

    def with_chat(self, chat: ChatPort) -> "JobRunner":
        """A runner with the same settings and stores but another chat port."""
        return JobRunner(
            chat=chat,
            consolidation=self._consolidation,
            sessions=self._sessions,
            jobs=self._jobs,
            runs=self._runs,
            clock=self._clock,
            ids=self._ids,
            max_concurrent=self._max_concurrent,
            poll_seconds=self._poll_seconds,
            shutdown_grace_seconds=self._grace,
            run_timeout_seconds=self._timeout,
        )

    async def recover(self) -> int:
        """Mark runs left `running` by a crash as `interrupted`; return how many."""
        return await self._runs.mark_interrupted(self._clock.now())

    async def run_once(self, now: datetime) -> list[JobRun]:
        """Do one Tick at `now`, run every Claimed job and return the finished runs."""
        tasks = await self._launch(now)
        finished = await asyncio.gather(*tasks)
        return [run for run in finished if run is not None]

    async def run(self) -> None:
        """Recover, then poll until cancelled; on cancel, give runs the grace period."""
        await self.recover()
        while True:
            tasks = await self._launch(self._clock.now())
            try:
                if tasks:
                    await asyncio.wait(tasks)
                await asyncio.sleep(self._poll_seconds)
            except asyncio.CancelledError:
                await self._drain(tasks)
                raise

    async def _launch(self, now: datetime) -> list["asyncio.Task[JobRun | None]"]:
        claimed = await tick(self._jobs, _At(now))
        return [asyncio.ensure_future(self._run_claimed(item)) for item in claimed]

    async def _drain(self, tasks: Collection["asyncio.Task[JobRun | None]"]) -> None:
        pending = {task for task in tasks if not task.done()}
        if not pending:
            return
        _, pending = await asyncio.wait(pending, timeout=self._grace)
        for task in pending:
            task.cancel()
        if pending:
            await asyncio.wait(pending)

    async def _run_claimed(self, claimed: ClaimedJob) -> JobRun | None:
        async with self._slots:
            run = JobRun(
                id=self._ids.new_id(),
                job_id=claimed.job.id,
                occurrence=claimed.scheduled_for,
                started_at=self._clock.now(),
            )
            try:
                await self._runs.save(run)
            except Exception:
                _log.exception("could not record job run", extra={"job_id": run.job_id})
                return None
            started = time.monotonic()
            finished = await self._execute(claimed, run)
            await self._finish(claimed, finished, time.monotonic() - started)
            return finished

    async def _execute(self, claimed: ClaimedJob, run: JobRun) -> JobRun:
        try:
            if claimed.job.kind is JobKind.PROMPT:
                session = await self._chat.start_session(claimed.job.user_id)
                run = replace(run, session_id=session.id)
            async with asyncio.timeout(self._timeout):
                if claimed.job.kind is JobKind.CONSOLIDATE:
                    return await self._consolidate(claimed, run)
                return await self._prompt(claimed, run, session)
        except asyncio.CancelledError:
            await self._finish(claimed, self._ended(run, OUTCOME_INTERRUPTED), 0.0)
            raise
        except TimeoutError:
            return self._ended(run, OUTCOME_FAILED, error_code=TIMEOUT_ERROR_CODE)
        except AgentError as exc:
            return self._ended(run, OUTCOME_FAILED, error_code=exc.code)
        except Exception:
            _log.exception("job run crashed", extra={"job_id": run.job_id})
            return self._ended(run, OUTCOME_FAILED, error_code=INTERNAL_ERROR_CODE)

    async def _prompt(self, claimed: ClaimedJob, run: JobRun, session: Session) -> JobRun:
        reply = await self._chat.chat(session, claimed.job.prompt)
        return self._ended(run, reply.stop.value, error_code=reply.error_code)

    async def _consolidate(self, claimed: ClaimedJob, run: JobRun) -> JobRun:
        result = await self._consolidation.execute(claimed.job.user_id)
        return replace(
            self._ended(run, OUTCOME_CONSOLIDATED),
            episodes_consolidated=result.episodes_consolidated,
            facts_stored=result.facts_stored,
            facts_skipped=result.facts_skipped,
        )

    def _ended(self, run: JobRun, outcome: str, error_code: str | None = None) -> JobRun:
        return replace(run, outcome=outcome, finished_at=self._clock.now(), error_code=error_code)

    async def _finish(self, claimed: ClaimedJob, run: JobRun, seconds: float) -> None:
        """Log the outcome, store it, prune old runs and delete their Sessions."""
        succeeded = run.outcome in (LoopStop.ANSWERED.value, OUTCOME_CONSOLIDATED)
        log = _log.info if succeeded else _log.warning
        log(
            "job run finished",
            extra={
                "job_id": run.job_id,
                "kind": claimed.job.kind.value,
                "occurrence": run.occurrence.isoformat(),
                "session_id": run.session_id,
                "outcome": run.outcome,
                "error_code": run.error_code,
                "duration_seconds": round(seconds, 3),
            },
        )
        try:
            await self._runs.update(run)
            for session_id in await self._runs.prune(run.job_id):
                await self._sessions.delete(session_id)
        except Exception:
            _log.exception("could not finish recording job run", extra={"job_id": run.job_id})
