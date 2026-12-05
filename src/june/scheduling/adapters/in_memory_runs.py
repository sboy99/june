"""`RunStore` adapter that keeps Job runs in a dict, for tests and offline runs."""

from dataclasses import replace
from datetime import datetime

from june.scheduling.domain.run import OUTCOME_INTERRUPTED, OUTCOME_RUNNING, RUN_RETENTION, JobRun
from june.shared import PermanentAdapterError
from june.shared.helpers import require_adapter_text


class InMemoryRunStore:
    """Stores immutable `JobRun` values by id."""

    def __init__(self) -> None:
        self._runs: dict[str, JobRun] = {}

    async def save(self, run: JobRun) -> None:
        if run.id in self._runs:
            raise PermanentAdapterError("run id already exists")
        self._runs[run.id] = run

    async def update(self, run: JobRun) -> None:
        if run.id not in self._runs:
            raise PermanentAdapterError("run id not found")
        self._runs[run.id] = run

    async def list_recent(self, job_id: str, limit: int) -> list[JobRun]:
        require_adapter_text(job_id, "job id")
        return self._newest_first(job_id)[:limit]

    async def mark_interrupted(self, now: datetime) -> int:
        leftovers = [r for r in self._runs.values() if r.outcome == OUTCOME_RUNNING]
        for run in leftovers:
            self._runs[run.id] = replace(run, outcome=OUTCOME_INTERRUPTED, finished_at=now)
        return len(leftovers)

    async def prune(self, job_id: str) -> list[str]:
        require_adapter_text(job_id, "job id")
        stale = self._newest_first(job_id)[RUN_RETENTION:]
        for run in stale:
            del self._runs[run.id]
        return [r.session_id for r in stale if r.session_id is not None]

    def _newest_first(self, job_id: str) -> list[JobRun]:
        owned = [r for r in self._runs.values() if r.job_id == job_id]
        return sorted(owned, key=lambda r: (r.started_at, r.id), reverse=True)
