"""Helpers shared by the SQLite adapters of the scheduling module."""

import asyncio
import sqlite3
import threading
from collections.abc import Callable
from datetime import datetime
from pathlib import Path

from june.shared import AdapterError, PermanentAdapterError, TransientAdapterError

_BUSY_MARKERS = ("locked", "busy")
BUSY_TIMEOUT_SECONDS = 5.0


def translate(exc: sqlite3.Error) -> AdapterError:
    text = f"sqlite store failed: {type(exc).__name__}"
    if isinstance(exc, sqlite3.OperationalError) and any(
        marker in str(exc).lower() for marker in _BUSY_MARKERS
    ):
        return TransientAdapterError(text, cause=exc)
    return PermanentAdapterError(text, cause=exc)


def stamp(value: datetime) -> str:
    """Fixed-width UTC text, so string order equals time order."""
    return value.isoformat(timespec="microseconds")


class SqliteExecutor:
    """One SQLite connection behind a lock; work runs in a worker thread, errors are translated."""

    def __init__(
        self,
        path: Path | str,
        schema: str,
        migrate: Callable[[sqlite3.Connection], None] | None = None,
    ) -> None:
        self._lock = threading.Lock()
        try:
            self._conn = sqlite3.connect(
                str(path), timeout=BUSY_TIMEOUT_SECONDS, check_same_thread=False
            )
            self._conn.row_factory = sqlite3.Row
            self._conn.executescript(schema)
            if migrate is not None:
                with self._conn:
                    migrate(self._conn)
        except sqlite3.Error as exc:
            raise translate(exc) from exc

    @property
    def connection(self) -> sqlite3.Connection:
        """The raw connection, for tests and diagnostics; real work goes through `run`."""
        return self._conn

    def close(self) -> None:
        with self._lock:
            self._conn.close()

    async def run[T](self, work: Callable[[sqlite3.Connection], T]) -> T:
        """Run `work` in a transaction on a worker thread; commit on success, roll back on error."""
        return await asyncio.to_thread(self._run_locked, work)

    def _run_locked[T](self, work: Callable[[sqlite3.Connection], T]) -> T:
        with self._lock:
            try:
                with self._conn:
                    return work(self._conn)
            except sqlite3.Error as exc:
                raise translate(exc) from exc
