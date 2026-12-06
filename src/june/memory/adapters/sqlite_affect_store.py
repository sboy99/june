"""`AffectStore` on SQLite: its own `affect.db`, one writer connection, one transaction per write.

Two tables: `states` (one row per user) and `events` (append only). The file has its own
`PRAGMA user_version`, separate from the memory index database (ADR 0031).
"""

import asyncio
import contextlib
import json
import sqlite3
import threading
from collections.abc import Callable
from datetime import datetime
from pathlib import Path

from june.memory.domain import (
    AffectDynamics,
    AffectEvent,
    AffectSnapshot,
    AppraisalTable,
    EventKind,
    Mood,
    RelationshipState,
    apply_event,
    decay_snapshot,
    initial_snapshot,
)
from june.shared import (
    AdapterError,
    Clock,
    DomainError,
    IdGenerator,
    PermanentAdapterError,
    TransientAdapterError,
)
from june.shared.helpers import require_adapter_text

SCHEMA_VERSION = 1
BUSY_TIMEOUT_MS = 5000
_BUSY_MARKERS = ("locked", "busy")
INVALID_EVENT_MESSAGE = "invalid affect event"
_CORRUPT_MESSAGE = "stored affect data is corrupt"
_SCHEMA = f"""
CREATE TABLE IF NOT EXISTS states (
    user_id TEXT PRIMARY KEY,
    rapport REAL NOT NULL,
    trust REAL NOT NULL,
    valence REAL NOT NULL,
    arousal REAL NOT NULL,
    mood_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS events (
    seq INTEGER PRIMARY KEY AUTOINCREMENT,
    id TEXT NOT NULL UNIQUE,
    user_id TEXT NOT NULL,
    session_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    rapport_delta REAL NOT NULL,
    trust_delta REAL NOT NULL,
    valence_delta REAL NOT NULL,
    arousal_delta REAL NOT NULL,
    source_episodes TEXT NOT NULL,
    created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS events_user ON events (user_id, seq);
PRAGMA user_version = {SCHEMA_VERSION};
"""


def _translate(exc: sqlite3.Error) -> AdapterError:
    text = f"sqlite affect store failed: {type(exc).__name__}"
    if isinstance(exc, sqlite3.OperationalError) and any(
        marker in str(exc).lower() for marker in _BUSY_MARKERS
    ):
        return TransientAdapterError(text, cause=exc)
    return PermanentAdapterError(text, cause=exc)


def _snapshot_from_row(row: sqlite3.Row) -> AffectSnapshot:
    return AffectSnapshot(
        RelationshipState(row["rapport"], row["trust"]),
        Mood(row["valence"], row["arousal"], datetime.fromisoformat(row["mood_at"])),
    )


def _event_from_row(row: sqlite3.Row) -> AffectEvent:
    return AffectEvent(
        id=row["id"],
        user_id=row["user_id"],
        session_id=row["session_id"],
        kind=EventKind(row["kind"]),
        rapport_delta=row["rapport_delta"],
        trust_delta=row["trust_delta"],
        valence_delta=row["valence_delta"],
        arousal_delta=row["arousal_delta"],
        source_episodes=tuple(json.loads(row["source_episodes"])),
        created_at=datetime.fromisoformat(row["created_at"]),
    )


def _write_state(conn: sqlite3.Connection, user_id: str, snapshot: AffectSnapshot) -> None:
    conn.execute(
        "INSERT INTO states VALUES (?,?,?,?,?,?) ON CONFLICT (user_id) DO UPDATE SET "
        "rapport=excluded.rapport, trust=excluded.trust, valence=excluded.valence, "
        "arousal=excluded.arousal, mood_at=excluded.mood_at",
        (
            user_id,
            snapshot.state.rapport,
            snapshot.state.trust,
            snapshot.mood.valence,
            snapshot.mood.arousal,
            snapshot.mood.at.isoformat(),
        ),
    )


def _write_event(conn: sqlite3.Connection, event: AffectEvent) -> None:
    conn.execute(
        "INSERT INTO events (id, user_id, session_id, kind, rapport_delta, trust_delta, "
        "valence_delta, arousal_delta, source_episodes, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)",
        (
            event.id,
            event.user_id,
            event.session_id,
            event.kind.value,
            event.rapport_delta,
            event.trust_delta,
            event.valence_delta,
            event.arousal_delta,
            json.dumps(list(event.source_episodes)),
            event.created_at.isoformat(),
        ),
    )


class SqliteAffectStore:
    """Persists relationship state, mood and affect events in a SQLite file."""

    def __init__(
        self,
        path: Path | str,
        dynamics: AffectDynamics,
        table: AppraisalTable,
        clock: Clock,
        ids: IdGenerator,
    ) -> None:
        self._dynamics = dynamics
        self._table = table
        self._clock = clock
        self._ids = ids
        self._lock = threading.Lock()
        try:
            self._conn = sqlite3.connect(str(path), check_same_thread=False, isolation_level=None)
            self._conn.row_factory = sqlite3.Row
            self._conn.execute(f"PRAGMA busy_timeout = {BUSY_TIMEOUT_MS}")
            self._migrate()
        except sqlite3.Error as exc:
            raise _translate(exc) from exc

    def close(self) -> None:
        with self._lock:
            self._conn.close()

    def _migrate(self) -> None:
        version = int(self._conn.execute("PRAGMA user_version").fetchone()[0])
        if version > SCHEMA_VERSION:
            raise PermanentAdapterError("affect database was written by a newer version")
        if version < SCHEMA_VERSION:
            self._conn.executescript(f"BEGIN IMMEDIATE;\n{_SCHEMA}\nCOMMIT;")

    async def record(
        self, user_id: str, kind: EventKind, *, session_id: str, source_episodes: tuple[str, ...]
    ) -> AffectEvent:
        require_adapter_text(user_id, "user id")
        event_id = self._ids.new_id()

        def write(conn: sqlite3.Connection) -> AffectEvent:
            now = self._clock.now()
            row = conn.execute("SELECT * FROM states WHERE user_id = ?", (user_id,)).fetchone()
            current = (
                initial_snapshot(self._dynamics.core, now)
                if row is None
                else (_snapshot_from_row(row))
            )
            try:
                updated, event = apply_event(
                    current,
                    self._table.rule_for(kind),
                    self._dynamics,
                    now,
                    event_id=event_id,
                    user_id=user_id,
                    session_id=session_id,
                    kind=kind,
                    source_episodes=source_episodes,
                )
            except DomainError as exc:
                raise PermanentAdapterError(INVALID_EVENT_MESSAGE) from exc
            _write_state(conn, user_id, updated)
            _write_event(conn, event)
            return event

        return await self._run(write, write_lock=True)

    async def snapshot(self, user_id: str, at: datetime) -> AffectSnapshot:
        require_adapter_text(user_id, "user id")

        def read(conn: sqlite3.Connection) -> AffectSnapshot:
            row = conn.execute("SELECT * FROM states WHERE user_id = ?", (user_id,)).fetchone()
            current = (
                initial_snapshot(self._dynamics.core, at)
                if row is None
                else (_snapshot_from_row(row))
            )
            return decay_snapshot(current, self._dynamics, at)

        return await self._run(read)

    async def history(self, user_id: str, limit: int) -> tuple[AffectEvent, ...]:
        require_adapter_text(user_id, "user id")
        if limit <= 0:
            return ()

        def read(conn: sqlite3.Connection) -> tuple[AffectEvent, ...]:
            rows = conn.execute(
                "SELECT * FROM events WHERE user_id = ? ORDER BY seq DESC LIMIT ?",
                (user_id, limit),
            ).fetchall()
            return tuple(_event_from_row(row) for row in rows)

        return await self._run(read)

    async def _run[T](
        self, work: Callable[[sqlite3.Connection], T], *, write_lock: bool = False
    ) -> T:
        return await asyncio.to_thread(self._run_locked, work, write_lock)

    def _run_locked[T](self, work: Callable[[sqlite3.Connection], T], write_lock: bool) -> T:
        with self._lock:
            try:
                if write_lock:
                    return self._in_transaction(work)
                return work(self._conn)
            except sqlite3.Error as exc:
                raise _translate(exc) from exc
            except (DomainError, ValueError, KeyError, TypeError) as exc:
                raise PermanentAdapterError(_CORRUPT_MESSAGE, cause=exc) from exc

    def _in_transaction[T](self, work: Callable[[sqlite3.Connection], T]) -> T:
        self._conn.execute("BEGIN IMMEDIATE")
        try:
            result = work(self._conn)
            self._conn.execute("COMMIT")
        except BaseException:
            with contextlib.suppress(sqlite3.Error):
                self._conn.execute("ROLLBACK")
            raise
        return result
