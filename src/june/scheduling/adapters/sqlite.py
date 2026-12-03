"""`JobStore` adapter on SQLite: one connection, a lock, work in a worker thread."""

import asyncio
import sqlite3
import threading
from collections.abc import Callable
from datetime import datetime
from pathlib import Path

from june.observability import get_logger
from june.scheduling.job import MAX_JOBS_PER_USER, Job, JobKind
from june.scheduling.schedule import Schedule
from june.shared import (
    AdapterError,
    DomainError,
    PermanentAdapterError,
    TransientAdapterError,
)
from june.shared.helpers import require_adapter_text

_log = get_logger(__name__)
_SCHEMA = """
CREATE TABLE IF NOT EXISTS jobs (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    name TEXT NOT NULL,
    prompt TEXT NOT NULL,
    schedule TEXT NOT NULL,
    enabled INTEGER NOT NULL,
    next_run_at TEXT NOT NULL,
    last_run_at TEXT,
    created_at TEXT NOT NULL,
    kind TEXT NOT NULL DEFAULT 'prompt'
);
CREATE INDEX IF NOT EXISTS jobs_user ON jobs (user_id, created_at, id);
CREATE INDEX IF NOT EXISTS jobs_due ON jobs (enabled, next_run_at);
"""
BUSY_TIMEOUT_SECONDS = 5.0
_BUSY_MARKERS = ("locked", "busy")


def _translate(exc: sqlite3.Error) -> AdapterError:
    text = f"sqlite job store failed: {type(exc).__name__}"
    if isinstance(exc, sqlite3.OperationalError) and any(
        marker in str(exc).lower() for marker in _BUSY_MARKERS
    ):
        return TransientAdapterError(text, cause=exc)
    return PermanentAdapterError(text, cause=exc)


def _stamp(value: datetime) -> str:
    """Fixed-width UTC text, so string order equals time order."""
    return value.isoformat(timespec="microseconds")


def _load(row: sqlite3.Row) -> Job:
    try:
        return Job(
            id=row["id"],
            user_id=row["user_id"],
            name=row["name"],
            prompt=row["prompt"],
            schedule=Schedule.parse(row["schedule"]),
            enabled=bool(row["enabled"]),
            next_run_at=datetime.fromisoformat(row["next_run_at"]),
            last_run_at=(
                None if row["last_run_at"] is None else datetime.fromisoformat(row["last_run_at"])
            ),
            created_at=datetime.fromisoformat(row["created_at"]),
            kind=JobKind(row["kind"]),
        )
    except (ValueError, TypeError, DomainError) as exc:
        raise PermanentAdapterError("stored job is corrupt", cause=exc) from exc


def _load_readable(rows: list[sqlite3.Row]) -> list[Job]:
    jobs: list[Job] = []
    for row in rows:
        try:
            jobs.append(_load(row))
        except PermanentAdapterError:
            _log.warning("skipping corrupt stored job", extra={"job_id": str(row["id"])})
    return jobs


def _select_owned(conn: sqlite3.Connection, user_id: str, job_id: str) -> sqlite3.Row | None:
    row: sqlite3.Row | None = conn.execute(
        "SELECT * FROM jobs WHERE id = ? AND user_id = ?", (job_id, user_id)
    ).fetchone()
    return row


class SqliteJobStore:
    """Persists Jobs in a SQLite file; claims are a single compare-and-set UPDATE."""

    def __init__(self, path: Path | str) -> None:
        self._lock = threading.Lock()
        try:
            self._conn = sqlite3.connect(
                str(path), timeout=BUSY_TIMEOUT_SECONDS, check_same_thread=False
            )
            self._conn.row_factory = sqlite3.Row
            self._conn.executescript(_SCHEMA)
            self._add_missing_columns()
        except sqlite3.Error as exc:
            raise _translate(exc) from exc

    def _add_missing_columns(self) -> None:
        """Bring a `jobs` table created before the `kind` column up to date."""
        columns = {row["name"] for row in self._conn.execute("PRAGMA table_info(jobs)")}
        if "kind" not in columns:
            with self._conn:
                self._conn.execute(
                    "ALTER TABLE jobs ADD COLUMN kind TEXT NOT NULL DEFAULT 'prompt'"
                )

    def close(self) -> None:
        with self._lock:
            self._conn.close()

    async def add(self, job: Job) -> None:
        def write(conn: sqlite3.Connection) -> None:
            inserted = conn.execute(
                "INSERT INTO jobs (id, user_id, name, prompt, schedule, enabled, "
                "next_run_at, last_run_at, created_at, kind) SELECT ?,?,?,?,?,?,?,?,?,? "
                "WHERE (SELECT COUNT(*) FROM jobs WHERE user_id = ?) < ?",
                (
                    job.id,
                    job.user_id,
                    job.name,
                    job.prompt,
                    job.schedule.text,
                    int(job.enabled),
                    _stamp(job.next_run_at),
                    None if job.last_run_at is None else _stamp(job.last_run_at),
                    _stamp(job.created_at),
                    job.kind.value,
                    job.user_id,
                    MAX_JOBS_PER_USER,
                ),
            )
            if inserted.rowcount == 0:
                raise DomainError(f"a user may have at most {MAX_JOBS_PER_USER} jobs")

        await self._run(write)

    async def get(self, user_id: str, job_id: str) -> Job | None:
        require_adapter_text(user_id, "user id")
        require_adapter_text(job_id, "job id")

        def read(conn: sqlite3.Connection) -> Job | None:
            row = _select_owned(conn, user_id, job_id)
            return None if row is None else _load(row)

        return await self._run(read)

    async def list_for_user(self, user_id: str) -> list[Job]:
        require_adapter_text(user_id, "user id")

        def read(conn: sqlite3.Connection) -> list[Job]:
            rows = conn.execute(
                "SELECT * FROM jobs WHERE user_id = ? ORDER BY created_at, id", (user_id,)
            ).fetchall()
            return [_load(row) for row in rows]

        return await self._run(read)

    async def remove(self, user_id: str, job_id: str) -> bool:
        require_adapter_text(user_id, "user id")
        require_adapter_text(job_id, "job id")
        return await self._run(
            lambda conn: (
                conn.execute(
                    "DELETE FROM jobs WHERE id = ? AND user_id = ?", (job_id, user_id)
                ).rowcount
                > 0
            )
        )

    async def set_enabled(
        self, user_id: str, job_id: str, enabled: bool, now: datetime
    ) -> Job | None:
        require_adapter_text(user_id, "user id")
        require_adapter_text(job_id, "job id")

        def write(conn: sqlite3.Connection) -> Job | None:
            conn.execute("BEGIN IMMEDIATE")
            row = _select_owned(conn, user_id, job_id)
            if row is None:
                return None
            current = _load(row)
            updated = current.with_enabled(enabled, now)
            if updated == current:
                return current
            if enabled:
                conn.execute(
                    "UPDATE jobs SET enabled = 1, next_run_at = ? WHERE id = ?",
                    (_stamp(updated.next_run_at), job_id),
                )
            else:
                conn.execute("UPDATE jobs SET enabled = 0 WHERE id = ?", (job_id,))
            return updated

        return await self._run(write)

    async def list_due(self, now: datetime) -> list[Job]:
        def read(conn: sqlite3.Connection) -> list[Job]:
            rows = conn.execute(
                "SELECT * FROM jobs WHERE enabled = 1 AND next_run_at <= ? "
                "ORDER BY next_run_at, id",
                (_stamp(now),),
            ).fetchall()
            return _load_readable(rows)

        return await self._run(read)

    async def claim(
        self,
        job_id: str,
        expected_next_run_at: datetime,
        new_next_run_at: datetime,
        claimed_at: datetime,
    ) -> bool:
        require_adapter_text(job_id, "job id")
        return await self._run(
            lambda conn: (
                conn.execute(
                    "UPDATE jobs SET next_run_at = ?, last_run_at = ? "
                    "WHERE id = ? AND enabled = 1 AND next_run_at = ?",
                    (
                        _stamp(new_next_run_at),
                        _stamp(claimed_at),
                        job_id,
                        _stamp(expected_next_run_at),
                    ),
                ).rowcount
                > 0
            )
        )

    async def _run[T](self, work: Callable[[sqlite3.Connection], T]) -> T:
        return await asyncio.to_thread(self._run_locked, work)

    def _run_locked[T](self, work: Callable[[sqlite3.Connection], T]) -> T:
        with self._lock:
            try:
                with self._conn:
                    return work(self._conn)
            except sqlite3.Error as exc:
                raise _translate(exc) from exc
