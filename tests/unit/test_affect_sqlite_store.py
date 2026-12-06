import sqlite3
from datetime import timedelta

import pytest

from june.memory import EventKind
from june.memory.adapters.sqlite_affect_store import SCHEMA_VERSION, SqliteAffectStore
from june.shared import FixedClock, PermanentAdapterError, TransientAdapterError
from tests.affect_support import DYNAMICS, T0, TABLE, SeqIds

pytestmark = pytest.mark.unit


def open_store(path, clock=None):
    return SqliteAffectStore(path, DYNAMICS, TABLE, clock or FixedClock(T0), SeqIds())


async def test_state_and_history_survive_reopen(tmp_path):
    path = tmp_path / "affect.db"
    first = open_store(path)
    await first.record("u1", EventKind.THANKED, session_id="s1", source_episodes=("e1",))
    expected = await first.snapshot("u1", T0)
    first.close()

    second = open_store(path)

    assert await second.snapshot("u1", T0) == expected
    [event] = await second.history("u1", 5)
    assert (event.kind, event.source_episodes) == (EventKind.THANKED, ("e1",))
    second.close()


async def test_a_failed_event_write_leaves_no_event_and_no_state_change(tmp_path):
    path = tmp_path / "affect.db"
    store = open_store(path)
    await store.record("u1", EventKind.THANKED, session_id="s1", source_episodes=("e1",))
    before = await store.snapshot("u1", T0)
    with sqlite3.connect(path) as other:
        other.execute(
            "CREATE TRIGGER no_events BEFORE INSERT ON events "
            "BEGIN SELECT RAISE(ABORT, 'blocked'); END"
        )

    with pytest.raises(PermanentAdapterError):
        await store.record("u1", EventKind.RUDE, session_id="s1", source_episodes=("e2",))

    assert await store.snapshot("u1", T0) == before
    assert len(await store.history("u1", 10)) == 1
    store.close()


async def test_a_database_with_a_newer_version_is_refused(tmp_path):
    path = tmp_path / "affect.db"
    open_store(path).close()
    with sqlite3.connect(path) as other:
        other.execute(f"PRAGMA user_version = {SCHEMA_VERSION + 1}")

    with pytest.raises(PermanentAdapterError, match="newer"):
        open_store(path)


async def test_a_corrupt_file_is_refused_without_leaking_its_content(tmp_path):
    path = tmp_path / "affect.db"
    path.write_bytes(b"this is not a sqlite database at all " * 40)

    with pytest.raises(PermanentAdapterError) as info:
        open_store(path)

    assert "not a sqlite" not in str(info.value)


async def test_a_corrupt_row_is_reported_as_permanent(tmp_path):
    path = tmp_path / "affect.db"
    store = open_store(path)
    await store.record("u1", EventKind.THANKED, session_id="s1", source_episodes=("e1",))
    with sqlite3.connect(path) as other:
        other.execute("UPDATE states SET rapport = 7")

    with pytest.raises(PermanentAdapterError):
        await store.snapshot("u1", T0)
    store.close()


async def test_database_keeps_its_own_version_and_tables(tmp_path):
    path = tmp_path / "affect.db"
    open_store(path).close()

    with sqlite3.connect(path) as conn:
        version = conn.execute("PRAGMA user_version").fetchone()[0]
        tables = {r[0] for r in conn.execute("SELECT name FROM sqlite_master WHERE type='table'")}

    assert version == SCHEMA_VERSION
    assert {"states", "events"} <= tables


async def test_events_use_the_clock_at_record_time(tmp_path):
    clock = FixedClock(T0)
    store = open_store(tmp_path / "affect.db", clock)
    clock.advance(timedelta(hours=2))

    event = await store.record("u1", EventKind.PRAISED, session_id="s1", source_episodes=("e1",))

    assert event.created_at == T0 + timedelta(hours=2)
    store.close()


class _ClockSequence:
    def __init__(self, *times):
        self._times = list(times)

    def now(self):
        return self._times.pop(0)


class _CommitFailsOnce:
    """Connection wrapper whose first COMMIT fails and leaves the transaction open."""

    def __init__(self, conn):
        self._conn = conn
        self._failed = False

    def execute(self, sql, *args):
        if sql == "COMMIT" and not self._failed:
            self._failed = True
            raise sqlite3.OperationalError("database is locked")
        return self._conn.execute(sql, *args)

    def close(self):
        self._conn.close()


async def test_a_failed_commit_rolls_back_and_a_later_record_succeeds(tmp_path):
    store = open_store(tmp_path / "affect.db")
    store._conn = _CommitFailsOnce(store._conn)

    with pytest.raises(TransientAdapterError):
        await store.record("u1", EventKind.THANKED, session_id="s1", source_episodes=("e1",))
    await store.record("u1", EventKind.THANKED, session_id="s1", source_episodes=("e2",))

    [event] = await store.history("u1", 10)
    assert event.source_episodes == ("e2",)
    store.close()


async def test_the_clock_is_read_while_the_write_lock_is_held(tmp_path):
    held = []

    class LockProbeClock:
        def now(self):
            held.append(store._lock.locked())
            return T0

    store = open_store(tmp_path / "affect.db", LockProbeClock())

    await store.record("u1", EventKind.THANKED, session_id="s1", source_episodes=("e1",))

    assert held and all(held)
    store.close()


async def test_out_of_order_timestamps_never_move_the_mood_time_backwards(tmp_path):
    later = T0 + timedelta(minutes=10)
    store = open_store(tmp_path / "affect.db", _ClockSequence(later, T0))

    await store.record("u1", EventKind.THANKED, session_id="s1", source_episodes=("e1",))
    await store.record("u1", EventKind.THANKED, session_id="s1", source_episodes=("e2",))

    assert (await store.snapshot("u1", T0)).mood.at == later
    store.close()
