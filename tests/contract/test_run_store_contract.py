"""One contract suite run against every `RunStore` adapter (SHIP-346)."""

from collections.abc import Callable
from datetime import UTC, datetime, timedelta
from pathlib import Path

import pytest

from june.scheduling import RUN_RETENTION, JobRun, RunStore
from june.scheduling.adapters.in_memory_runs import InMemoryRunStore
from june.scheduling.adapters.sqlite_runs import SqliteRunStore
from june.shared import DomainError, PermanentAdapterError

pytestmark = pytest.mark.contract

T0 = datetime(2026, 1, 1, tzinfo=UTC)

FACTORIES: list[tuple[str, Callable[[Path], RunStore]]] = [
    ("in_memory", lambda tmp: InMemoryRunStore()),
    ("sqlite", lambda tmp: SqliteRunStore(tmp / "jobs.db")),
]


def run(run_id: str = "r1", job: str = "j1", minutes: int = 0, **overrides) -> JobRun:
    fields = {
        "id": run_id,
        "job_id": job,
        "occurrence": T0 + timedelta(minutes=minutes),
        "started_at": T0 + timedelta(minutes=minutes, seconds=1),
        "outcome": "running",
    }
    return JobRun(**{**fields, **overrides})


@pytest.fixture(params=[pytest.param(f, id=name) for name, f in FACTORIES])
def store(request: pytest.FixtureRequest, tmp_path: Path) -> RunStore:
    return request.param(tmp_path)


async def test_save_then_list_round_trips_every_field(store):
    original = run(
        outcome="consolidated",
        finished_at=T0 + timedelta(minutes=1),
        error_code="E",
        session_id="s1",
        episodes_consolidated=3,
        facts_stored=2,
        facts_skipped=1,
    )
    await store.save(original)

    assert await store.list_recent("j1", 10) == [original]


async def test_update_replaces_the_stored_run(store):
    await store.save(run())
    done = run(outcome="answered", finished_at=T0 + timedelta(minutes=2), session_id="s1")

    await store.update(done)

    assert await store.list_recent("j1", 10) == [done]


async def test_update_of_an_unknown_run_raises(store):
    with pytest.raises(PermanentAdapterError):
        await store.update(run("missing"))


async def test_saving_a_duplicate_id_raises(store):
    await store.save(run())

    with pytest.raises(PermanentAdapterError):
        await store.save(run())


async def test_list_recent_is_newest_first_limited_and_scoped_to_the_job(store):
    for i in range(3):
        await store.save(run(f"r{i}", minutes=i))
    await store.save(run("other", job="j2"))

    recent = await store.list_recent("j1", 2)

    assert [r.id for r in recent] == ["r2", "r1"]


async def test_mark_interrupted_ends_only_running_rows(store):
    await store.save(run("live"))
    finished = run("done", minutes=1, outcome="answered", finished_at=T0 + timedelta(minutes=2))
    await store.save(finished)
    now = T0 + timedelta(hours=1)

    count = await store.mark_interrupted(now)

    assert count == 1
    by_id = {r.id: r for r in await store.list_recent("j1", 10)}
    assert by_id["live"].outcome == "interrupted"
    assert by_id["live"].finished_at == now
    assert by_id["done"] == finished


async def test_prune_keeps_the_newest_runs_and_reports_pruned_session_ids(store):
    for i in range(RUN_RETENTION + 1):
        await store.save(run(f"r{i:03d}", minutes=i, outcome="answered", session_id=f"s{i}"))
    await store.save(run("keep-other", job="j2", session_id="sx"))

    pruned = await store.prune("j1")

    assert pruned == ["s0"]
    remaining = await store.list_recent("j1", RUN_RETENTION + 10)
    assert len(remaining) == RUN_RETENTION
    assert remaining[-1].id == "r001"
    assert len(await store.list_recent("j2", 10)) == 1


async def test_prune_under_the_limit_prunes_nothing(store):
    await store.save(run(session_id="s1"))

    assert await store.prune("j1") == []


async def test_prune_skips_runs_without_a_session(store):
    for i in range(RUN_RETENTION + 1):
        await store.save(run(f"r{i:03d}", minutes=i))

    assert await store.prune("j1") == []
    assert len(await store.list_recent("j1", RUN_RETENTION + 10)) == RUN_RETENTION


async def test_blank_ids_raise_permanent_adapter_error(store):
    with pytest.raises(PermanentAdapterError):
        await store.list_recent(" ", 1)
    with pytest.raises(PermanentAdapterError):
        await store.prune("")


def test_job_run_rejects_naive_times_and_blank_ids():
    with pytest.raises(DomainError):
        run(started_at=datetime(2026, 1, 1))
    with pytest.raises(DomainError):
        run(job=" ")


async def test_sqlite_runs_survive_reopening_the_file(tmp_path):
    first = SqliteRunStore(tmp_path / "jobs.db")
    await first.save(run(session_id="s1"))
    first.close()

    second = SqliteRunStore(tmp_path / "jobs.db")

    assert [r.id for r in await second.list_recent("j1", 10)] == ["r1"]
