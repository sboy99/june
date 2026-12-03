"""`RunStore` adapter on SQLite (table in `jobs.db`): one connection, a lock, a worker thread."""

import asyncio
import sqlite3
import threading
from collections.abc import Callable
from datetime import datetime
from pathlib import Path

from june.scheduling.adapters.sqlite import BUSY_TIMEOUT_SECONDS
from june.scheduling.adapters.sqlite_common import stamp, translate
from june.scheduling.run import OUTCOME_INTERRUPTED, OUTCOME_RUNNING, RUN_RETENTION, JobRun
from june.shared import DomainError, PermanentAdapterError
from june.shared.helpers import require_adapter_text

_SCHEMA = """
CREATE TABLE IF NOT EXISTS job_runs (
    id TEXT PRIMARY KEY,
    job_id TEXT NOT NULL,
    occurrence TEXT NOT NULL,
    started_at TEXT NOT NULL,
    outcome TEXT NOT NULL,
    finished_at TEXT,
    error_code TEXT,
    session_id TEXT,
    episodes_consolidated INTEGER,
    facts_stored INTEGER,
    facts_skipped INTEGER
);
CREATE INDEX IF NOT EXISTS job_runs_job ON job_runs (job_id, started_at, id);
CREATE INDEX IF NOT EXISTS job_runs_outcome ON job_runs (outcome);
"""
_COLUMNS = (
    "id, job_id, occurrence, started_at, outcome, finished_at, error_code, "
    "session_id, episodes_consolidated, facts_stored, facts_skipped"
)


def _values(run: JobRun) -> tuple[object, ...]:
    finished = None if run.finished_at is None else stamp(run.finished_at)
    return (
        run.id,
        run.job_id,
        stamp(run.occurrence),
        stamp(run.started_at),
        run.outcome,
        finished,
        run.error_code,
        run.session_id,
        run.episodes_consolidated,
        run.facts_stored,
        run.facts_skipped,
    )


def _load(row: sqlite3.Row) -> JobRun:
    try:
        finished = row["finished_at"]
        return JobRun(
            id=row["id"],
            job_id=row["job_id"],
            occurrence=datetime.fromisoformat(row["occurrence"]),
            started_at=datetime.fromisoformat(row["started_at"]),
            outcome=row["outcome"],
            finished_at=None if finished is None else datetime.fromisoformat(finished),
            error_code=row["error_code"],
            session_id=row["session_id"],
            episodes_consolidated=row["episodes_consolidated"],
            facts_stored=row["facts_stored"],
            facts_skipped=row["facts_skipped"],
        )
    except (ValueError, TypeError, DomainError) as exc:
        raise PermanentAdapterError("stored job run is corrupt", cause=exc) from exc


class SqliteRunStore:
    """Persists Job runs in the `job_runs` table of a SQLite file."""

    def __init__(self, path: Path | str) -> None:
        self._lock = threading.Lock()
        try:
            self._conn = sqlite3.connect(
                str(path), timeout=BUSY_TIMEOUT_SECONDS, check_same_thread=False
            )
            self._conn.row_factory = sqlite3.Row
            self._conn.executescript(_SCHEMA)
        except sqlite3.Error as exc:
            raise translate(exc) from exc

    def close(self) -> None:
        with self._lock:
            self._conn.close()

    async def save(self, run: JobRun) -> None:
        def write(conn: sqlite3.Connection) -> None:
            try:
                conn.execute(
                    f"INSERT INTO job_runs ({_COLUMNS}) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
                    _values(run),
                )
            except sqlite3.IntegrityError as exc:
                raise PermanentAdapterError("run id already exists", cause=exc) from exc

        await self._run(write)

    async def update(self, run: JobRun) -> None:
        def write(conn: sqlite3.Connection) -> None:
            _, *rest = _values(run)
            changed = conn.execute(
                "UPDATE job_runs SET job_id=?, occurrence=?, started_at=?, outcome=?, "
                "finished_at=?, error_code=?, session_id=?, episodes_consolidated=?, "
                "facts_stored=?, facts_skipped=? WHERE id=?",
                (*rest, run.id),
            ).rowcount
            if changed == 0:
                raise PermanentAdapterError("run id not found")

        await self._run(write)

    async def list_recent(self, job_id: str, limit: int) -> list[JobRun]:
        require_adapter_text(job_id, "job id")

        def read(conn: sqlite3.Connection) -> list[JobRun]:
            rows = conn.execute(
                f"SELECT {_COLUMNS} FROM job_runs WHERE job_id = ? "
                "ORDER BY started_at DESC, id DESC LIMIT ?",
                (job_id, limit),
            ).fetchall()
            return [_load(row) for row in rows]

        return await self._run(read)

    async def mark_interrupted(self, now: datetime) -> int:
        return await self._run(
            lambda conn: (
                conn.execute(
                    "UPDATE job_runs SET outcome = ?, finished_at = ? WHERE outcome = ?",
                    (OUTCOME_INTERRUPTED, stamp(now), OUTCOME_RUNNING),
                ).rowcount
            )
        )

    async def prune(self, job_id: str) -> list[str]:
        require_adapter_text(job_id, "job id")

        def write(conn: sqlite3.Connection) -> list[str]:
            stale = conn.execute(
                "SELECT id, session_id FROM job_runs WHERE job_id = ? "
                "ORDER BY started_at DESC, id DESC LIMIT -1 OFFSET ?",
                (job_id, RUN_RETENTION),
            ).fetchall()
            conn.executemany("DELETE FROM job_runs WHERE id = ?", [(r["id"],) for r in stale])
            return [r["session_id"] for r in stale if r["session_id"] is not None]

        return await self._run(write)

    async def _run[T](self, work: Callable[[sqlite3.Connection], T]) -> T:
        return await asyncio.to_thread(self._run_locked, work)

    def _run_locked[T](self, work: Callable[[sqlite3.Connection], T]) -> T:
        with self._lock:
            try:
                with self._conn:
                    return work(self._conn)
            except sqlite3.Error as exc:
                raise translate(exc) from exc
