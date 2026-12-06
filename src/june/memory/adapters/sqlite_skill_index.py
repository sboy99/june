"""`SkillIndex` adapter: an FTS5 `skills` table in the memory database.

The skill files stay the source of truth; this table is a derived search index that the
skill store keeps in step (and can rebuild with `replace_all`).
"""

import asyncio
import sqlite3
import threading
from collections.abc import Callable, Sequence
from pathlib import Path

from june.memory.adapters.sqlite_fts import FTS_TOKENIZER, clean_query
from june.memory.adapters.sqlite_startup import configure_connection
from june.memory.domain import Skill
from june.observability import get_logger
from june.shared import AdapterError, PermanentAdapterError, TransientAdapterError

_log = get_logger(__name__)
_BUSY_MARKERS = ("locked", "busy")
_SCHEMA = f"""
CREATE VIRTUAL TABLE IF NOT EXISTS skills USING fts5(
    name, description, tokenize='{FTS_TOKENIZER}'
)
"""
_SEARCH = "SELECT name FROM skills WHERE skills MATCH ? ORDER BY bm25(skills), name LIMIT ?"
_Names = list[str]


def _translate(exc: sqlite3.Error) -> AdapterError:
    text = f"sqlite skill index failed: {type(exc).__name__}"
    if isinstance(exc, sqlite3.OperationalError) and any(
        marker in str(exc).lower() for marker in _BUSY_MARKERS
    ):
        return TransientAdapterError(text, cause=exc)
    return PermanentAdapterError(text, cause=exc)


class SqliteSkillIndex:
    """One SQLite connection guarded by a lock; every call runs in a worker thread."""

    def __init__(self, path: Path | str) -> None:
        self._lock = threading.Lock()
        try:
            self._conn = sqlite3.connect(str(path), check_same_thread=False)
            configure_connection(self._conn)
            self._conn.execute(_SCHEMA)
            self._conn.commit()
        except sqlite3.Error as exc:
            raise _translate(exc) from exc

    def close(self) -> None:
        with self._lock:
            self._conn.close()

    async def upsert(self, skill: Skill) -> None:
        def work(conn: sqlite3.Connection) -> None:
            self._replace(conn, skill)

        await self._run(work)

    async def delete(self, name: str) -> None:
        await self._run(lambda conn: conn.execute("DELETE FROM skills WHERE name = ?", (name,)))

    async def replace_all(self, skills: Sequence[Skill]) -> None:
        def work(conn: sqlite3.Connection) -> None:
            conn.execute("DELETE FROM skills")
            for skill in skills:
                self._replace(conn, skill)

        await self._run(work)

    async def search(self, query: str, *, limit: int) -> _Names:
        if limit < 1:
            raise PermanentAdapterError("limit must be at least 1")
        return await self._run(lambda conn: self._search(conn, query, limit))

    @staticmethod
    def _replace(conn: sqlite3.Connection, skill: Skill) -> None:
        conn.execute("DELETE FROM skills WHERE name = ?", (skill.name,))
        conn.execute(
            "INSERT INTO skills (name, description) VALUES (?, ?)", (skill.name, skill.description)
        )

    @staticmethod
    def _search(conn: sqlite3.Connection, query: str, limit: int) -> _Names:
        """Skills holding every word, or when none do, skills holding any word."""
        for operator in ("AND", "OR"):
            match = clean_query(query, operator)
            if not match:
                return []
            try:
                rows = conn.execute(_SEARCH, (match, limit)).fetchall()
            except sqlite3.OperationalError as exc:
                if "fts5" not in str(exc).lower():
                    raise
                _log.warning("skill search rejected the cleaned query: %s", type(exc).__name__)
                return []
            if rows:
                return [str(row[0]) for row in rows]
        return []

    async def _run[T](self, work: Callable[[sqlite3.Connection], T]) -> T:
        return await asyncio.to_thread(self._run_locked, work)

    def _run_locked[T](self, work: Callable[[sqlite3.Connection], T]) -> T:
        with self._lock:
            try:
                with self._conn:
                    return work(self._conn)
            except sqlite3.Error as exc:
                raise _translate(exc) from exc
