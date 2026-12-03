"""One contract suite run against every `JobStore` adapter (SHIP-345)."""

import sqlite3
from collections.abc import Callable
from datetime import UTC, datetime, timedelta
from pathlib import Path

import pytest

from june.scheduling import MAX_JOBS_PER_USER, Job, JobKind, JobStore, Schedule
from june.scheduling.adapters.in_memory import InMemoryJobStore
from june.scheduling.adapters.sqlite import SqliteJobStore
from june.shared import DomainError, PermanentAdapterError, TransientAdapterError

pytestmark = pytest.mark.contract

T0 = datetime(2026, 1, 1, tzinfo=UTC)

FACTORIES: list[tuple[str, Callable[[Path], JobStore]]] = [
    ("in_memory", lambda tmp: InMemoryJobStore()),
    ("sqlite", lambda tmp: SqliteJobStore(tmp / "jobs.db")),
]


def job(job_id: str = "j1", user: str = "u1", minutes: int = 0, **overrides) -> Job:
    fields = {
        "id": job_id,
        "user_id": user,
        "name": f"name-{job_id}",
        "prompt": "do it",
        "schedule": Schedule.parse("*/10 * * * *"),
        "next_run_at": T0 + timedelta(minutes=10),
        "created_at": T0 + timedelta(minutes=minutes),
    }
    return Job(**{**fields, **overrides})


@pytest.fixture(params=[pytest.param(f, id=name) for name, f in FACTORIES])
def store(request: pytest.FixtureRequest, tmp_path: Path) -> JobStore:
    return request.param(tmp_path)


async def test_add_then_get_round_trips_every_field(store):
    original = job(last_run_at=T0)
    await store.add(original)

    assert await store.get("u1", "j1") == original


async def test_get_of_a_missing_job_returns_none(store):
    assert await store.get("u1", "missing") is None


async def test_another_users_job_is_treated_as_not_found(store):
    await store.add(job())

    assert await store.get("u2", "j1") is None
    assert await store.remove("u2", "j1") is False
    assert await store.set_enabled("u2", "j1", False, T0) is None
    assert await store.get("u1", "j1") == job()


async def test_adding_a_duplicate_id_raises_permanent_adapter_error(store):
    await store.add(job())

    with pytest.raises(PermanentAdapterError):
        await store.add(job(name="other"))


async def test_a_user_cannot_exceed_the_job_limit_but_others_can(store):
    for n in range(MAX_JOBS_PER_USER):
        await store.add(job(f"j{n}"))

    with pytest.raises(DomainError):
        await store.add(job("one-too-many"))
    await store.add(job("other-user", user="u2"))
    await store.remove("u1", "j0")
    await store.add(job("fits-again"))


async def test_list_for_user_returns_only_that_users_jobs_oldest_first(store):
    await store.add(job("late", minutes=10))
    await store.add(job("early", minutes=1))
    await store.add(job("other", user="u2", minutes=5))

    listed = await store.list_for_user("u1")

    assert [j.id for j in listed] == ["early", "late"]
    assert await store.list_for_user("nobody") == []


async def test_remove_deletes_the_job_once(store):
    await store.add(job())

    assert await store.remove("u1", "j1") is True
    assert await store.remove("u1", "j1") is False
    assert await store.get("u1", "j1") is None


async def test_disabling_hides_the_job_from_list_due_and_enabling_recomputes_next_run(store):
    await store.add(job())
    later = T0 + timedelta(hours=5, seconds=17)

    disabled = await store.set_enabled("u1", "j1", False, later)
    assert disabled is not None and disabled.enabled is False
    assert await store.list_due(later) == []

    enabled = await store.set_enabled("u1", "j1", True, later)
    assert enabled is not None
    assert enabled.next_run_at == T0 + timedelta(hours=5, minutes=10)
    assert await store.get("u1", "j1") == enabled
    assert await store.list_due(later) == []


async def test_enabling_an_already_enabled_job_is_a_no_op(store):
    original = job()
    await store.add(original)

    result = await store.set_enabled("u1", "j1", True, T0 + timedelta(hours=5))

    assert result == original
    assert await store.get("u1", "j1") == original


async def test_list_due_returns_enabled_jobs_at_or_before_now_oldest_due_first(store):
    await store.add(job("later", next_run_at=T0 + timedelta(minutes=20)))
    await store.add(job("sooner", next_run_at=T0 + timedelta(minutes=10)))
    await store.add(job("future", next_run_at=T0 + timedelta(minutes=30)))

    due = await store.list_due(T0 + timedelta(minutes=20))

    assert [j.id for j in due] == ["sooner", "later"]


async def test_claim_advances_the_job_once_and_sets_last_run(store):
    await store.add(job())
    first_due = T0 + timedelta(minutes=10)
    new_next = T0 + timedelta(minutes=40)
    claimed_at = T0 + timedelta(minutes=35)

    won = await store.claim("j1", first_due, new_next, claimed_at)
    lost = await store.claim("j1", first_due, new_next, claimed_at)

    assert (won, lost) == (True, False)
    stored = await store.get("u1", "j1")
    assert stored is not None
    assert (stored.next_run_at, stored.last_run_at) == (new_next, claimed_at)


async def test_claim_fails_for_missing_or_disabled_jobs(store):
    await store.add(job())
    await store.set_enabled("u1", "j1", False, T0)
    due = T0 + timedelta(minutes=10)

    assert await store.claim("j1", due, due + timedelta(minutes=10), due) is False
    assert await store.claim("missing", due, due, due) is False


@pytest.mark.parametrize("blank", ["", "  "])
async def test_blank_ids_raise_permanent_adapter_error(store, blank):
    with pytest.raises(PermanentAdapterError):
        await store.get(blank, "j1")
    with pytest.raises(PermanentAdapterError):
        await store.get("u1", blank)
    with pytest.raises(PermanentAdapterError):
        await store.list_for_user(blank)
    with pytest.raises(PermanentAdapterError):
        await store.remove("u1", blank)
    with pytest.raises(PermanentAdapterError):
        await store.set_enabled(blank, "j1", True, T0)
    with pytest.raises(PermanentAdapterError):
        await store.claim(blank, T0, T0, T0)


async def test_sqlite_jobs_survive_reopening_the_file(tmp_path):
    path = tmp_path / "jobs.db"
    first = SqliteJobStore(path)
    await first.add(job())
    first.close()

    second = SqliteJobStore(path)

    assert await second.get("u1", "j1") == job()
    second.close()


def _corrupt(path: Path, column: str, value: str) -> None:
    conn = sqlite3.connect(path)
    conn.execute(f"UPDATE jobs SET {column} = ? WHERE id = 'j1'", (value,))
    conn.commit()
    conn.close()


@pytest.mark.parametrize(
    ("column", "value"),
    [("schedule", "garbage"), ("next_run_at", "not-a-date"), ("name", "")],
)
async def test_sqlite_corrupt_row_raises_on_get_and_is_skipped_by_list_due(tmp_path, column, value):
    path = tmp_path / "jobs.db"
    sqlite_store = SqliteJobStore(path)
    await sqlite_store.add(job("j1", next_run_at=T0))
    await sqlite_store.add(job("j2", next_run_at=T0))
    _corrupt(path, column, value)

    with pytest.raises(PermanentAdapterError, match="stored job is corrupt"):
        await sqlite_store.get("u1", "j1")
    due = await sqlite_store.list_due(T0 + timedelta(minutes=1))
    assert [j.id for j in due] == ["j2"]


async def test_sqlite_busy_database_raises_transient_adapter_error(tmp_path):
    path = tmp_path / "jobs.db"
    first = SqliteJobStore(path)
    await first.add(job())
    second = SqliteJobStore(path)
    second._executor.connection.execute("PRAGMA busy_timeout = 0")
    blocker = sqlite3.connect(path)
    blocker.execute("BEGIN EXCLUSIVE")

    with pytest.raises(TransientAdapterError):
        await second.claim("j1", T0, T0, T0)

    blocker.rollback()
    blocker.close()


async def test_sqlite_disabling_never_writes_next_run_at(tmp_path):
    path = tmp_path / "jobs.db"
    sqlite_store = SqliteJobStore(path)
    await sqlite_store.add(job())
    conn = sqlite3.connect(path)
    conn.execute(
        "CREATE TRIGGER guard BEFORE UPDATE OF next_run_at ON jobs "
        "BEGIN SELECT RAISE(ABORT, 'next_run_at written'); END"
    )
    conn.commit()
    conn.close()

    disabled = await sqlite_store.set_enabled("u1", "j1", False, T0)

    assert disabled is not None and disabled.enabled is False
    assert disabled.next_run_at == job().next_run_at


async def test_sqlite_sets_an_explicit_busy_timeout(tmp_path):
    from june.scheduling.adapters.sqlite_common import BUSY_TIMEOUT_SECONDS

    sqlite_store = SqliteJobStore(tmp_path / "jobs.db")

    timeout_ms = sqlite_store._executor.connection.execute("PRAGMA busy_timeout").fetchone()[0]
    assert timeout_ms == int(BUSY_TIMEOUT_SECONDS * 1000)


async def test_a_consolidate_job_round_trips_its_kind(store):
    original = job(kind=JobKind.CONSOLIDATE, prompt="")
    await store.add(original)

    assert await store.get("u1", "j1") == original


async def test_sqlite_stores_the_kind_in_a_kind_column(tmp_path):
    path = tmp_path / "jobs.db"
    sqlite_store = SqliteJobStore(path)
    await sqlite_store.add(job("j1", kind=JobKind.CONSOLIDATE, prompt=""))
    await sqlite_store.add(job("j2"))

    conn = sqlite3.connect(path)
    kinds = dict(conn.execute("SELECT id, kind FROM jobs").fetchall())
    conn.close()
    assert kinds == {"j1": "consolidate", "j2": "prompt"}


async def test_sqlite_adds_the_kind_column_to_a_database_that_lacks_it(tmp_path):
    path = tmp_path / "jobs.db"
    conn = sqlite3.connect(path)
    conn.execute(
        "CREATE TABLE jobs (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, name TEXT NOT NULL, "
        "prompt TEXT NOT NULL, schedule TEXT NOT NULL, enabled INTEGER NOT NULL, "
        "next_run_at TEXT NOT NULL, last_run_at TEXT, created_at TEXT NOT NULL)"
    )
    conn.execute(
        "INSERT INTO jobs VALUES ('old','u1','n','do it','*/10 * * * *',1,"
        "'2026-01-01T00:10:00.000000+00:00',NULL,'2026-01-01T00:00:00.000000+00:00')"
    )
    conn.commit()
    conn.close()

    sqlite_store = SqliteJobStore(path)

    loaded = await sqlite_store.get("u1", "old")
    assert loaded is not None
    assert loaded.kind is JobKind.PROMPT


async def test_sqlite_corrupt_kind_is_reported_as_a_corrupt_job(tmp_path):
    path = tmp_path / "jobs.db"
    sqlite_store = SqliteJobStore(path)
    await sqlite_store.add(job())
    _corrupt(path, "kind", "nonsense")

    with pytest.raises(PermanentAdapterError, match="stored job is corrupt"):
        await sqlite_store.get("u1", "j1")
