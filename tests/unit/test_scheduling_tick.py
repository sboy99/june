"""Tick behaviour over both stores (SHIP-345)."""

import asyncio
from collections.abc import Callable
from dataclasses import replace
from datetime import UTC, datetime, timedelta
from pathlib import Path

import pytest

from june.scheduling import InvalidSchedule, Job, JobStore, tick
from june.scheduling.adapters.in_memory import InMemoryJobStore
from june.scheduling.adapters.sqlite import SqliteJobStore
from june.shared import FixedClock

START = datetime(2026, 1, 1, 0, 0, tzinfo=UTC)


class SequentialIds:
    def __init__(self) -> None:
        self._n = 0

    def new_id(self) -> str:
        self._n += 1
        return f"job{self._n}"


FACTORIES: list[tuple[str, Callable[[Path], JobStore]]] = [
    ("in_memory", lambda tmp: InMemoryJobStore()),
    ("sqlite", lambda tmp: SqliteJobStore(tmp / "jobs.db")),
]


@pytest.fixture(params=[pytest.param(f, id=name) for name, f in FACTORIES])
def store(request: pytest.FixtureRequest, tmp_path: Path) -> JobStore:
    return request.param(tmp_path)


@pytest.fixture
def clock() -> FixedClock:
    return FixedClock(START)


@pytest.fixture
def ids() -> SequentialIds:
    return SequentialIds()


async def add(store, clock, ids, schedule="*/10 * * * *", user="u1") -> Job:
    job = Job.create(user_id=user, name="n", prompt="p", schedule=schedule, clock=clock, ids=ids)
    await store.add(job)
    return job


async def test_tick_with_nothing_due_claims_nothing(store, clock, ids):
    await add(store, clock, ids)

    assert await tick(store, clock) == []


async def test_tick_claims_a_due_job_once_and_advances_it(store, clock, ids):
    job = await add(store, clock, ids)
    clock.advance(timedelta(minutes=10, seconds=5))

    first = await tick(store, clock)
    second = await tick(store, clock)

    assert [(c.job.id, c.scheduled_for) for c in first] == [(job.id, job.next_run_at)]
    assert second == []
    stored = await store.get("u1", job.id)
    assert stored is not None
    assert stored.next_run_at == START + timedelta(minutes=20)
    assert stored.last_run_at == clock.now()


async def test_tick_coalesces_missed_occurrences_into_one_claim(store, clock, ids):
    job = await add(store, clock, ids)
    clock.advance(timedelta(hours=3, minutes=7))

    claimed = await tick(store, clock)

    # scheduled_for is the earliest missed occurrence (the one the claim is keyed on)
    assert [(c.job.id, c.scheduled_for) for c in claimed] == [
        (job.id, START + timedelta(minutes=10))
    ]
    stored = await store.get("u1", job.id)
    assert stored is not None
    assert stored.next_run_at == START + timedelta(hours=3, minutes=10)
    assert await tick(store, clock) == []


async def test_tick_does_not_claim_disabled_jobs_and_enabling_skips_catch_up(store, clock, ids):
    job = await add(store, clock, ids)
    await store.set_enabled("u1", job.id, False, clock.now())
    clock.advance(timedelta(hours=2))
    assert await tick(store, clock) == []

    await store.set_enabled("u1", job.id, True, clock.now())

    assert await tick(store, clock) == []
    clock.advance(timedelta(minutes=10))
    assert [c.job.id for c in await tick(store, clock)] == [job.id]


async def test_every_schedule_does_not_drift_with_a_late_tick(store, clock, ids):
    job = await add(store, clock, ids, schedule="@every 10m")
    clock.advance(timedelta(minutes=10, seconds=45))

    await tick(store, clock)

    stored = await store.get("u1", job.id)
    assert stored is not None
    assert stored.next_run_at == START + timedelta(minutes=20)


async def test_tick_claims_jobs_of_every_user(store, clock, ids):
    await add(store, clock, ids, user="u1")
    await add(store, clock, ids, user="u2")
    clock.advance(timedelta(minutes=10))

    assert len(await tick(store, clock)) == 2


async def test_a_job_removed_between_listing_and_claiming_is_skipped(clock, ids):
    inner = InMemoryJobStore()
    keep = await add(inner, clock, ids)
    gone = await add(inner, clock, ids)
    clock.advance(timedelta(minutes=10))

    class RemovesOnList:
        def __getattr__(self, name):
            return getattr(inner, name)

        async def list_due(self, now):
            due = await inner.list_due(now)
            await inner.remove("u1", gone.id)
            return due

    claimed = await tick(RemovesOnList(), clock)  # type: ignore[arg-type]

    assert [c.job.id for c in claimed] == [keep.id]


async def test_two_overlapping_ticks_claim_each_occurrence_once(tmp_path, clock, ids):
    path = tmp_path / "jobs.db"
    first, second = SqliteJobStore(path), SqliteJobStore(path)
    for _ in range(20):
        await add(first, clock, ids)
    clock.advance(timedelta(minutes=10))

    results = await asyncio.gather(tick(first, clock), tick(second, clock))

    claimed_ids = [c.job.id for batch in results for c in batch]
    assert len(claimed_ids) == 20
    assert len(set(claimed_ids)) == 20
    first.close()
    second.close()


async def test_a_corrupt_row_is_skipped_and_other_jobs_are_still_claimed(tmp_path, clock, ids):
    import sqlite3

    path = tmp_path / "jobs.db"
    sqlite_store = SqliteJobStore(path)
    bad = await add(sqlite_store, clock, ids)
    good = await add(sqlite_store, clock, ids)
    conn = sqlite3.connect(path)
    conn.execute("UPDATE jobs SET schedule = 'garbage' WHERE id = ?", (bad.id,))
    conn.commit()
    conn.close()
    clock.advance(timedelta(minutes=10))

    claimed = await tick(sqlite_store, clock)

    assert [c.job.id for c in claimed] == [good.id]
    sqlite_store.close()


class _ExplodingSchedule:
    def next_after(self, after, *, previous=None):
        raise InvalidSchedule("no occurrence within horizon")


async def test_tick_skips_a_job_that_raises_and_claims_the_rest(store, clock, ids, caplog):
    bad = replace(await add(store, clock, ids), prompt="TOP-SECRET-PROMPT")
    good = await add(store, clock, ids)
    clock.advance(timedelta(minutes=10, seconds=5))

    class Wrapped:
        def __getattr__(self, name):
            return getattr(store, name)

        async def list_due(self, now):
            jobs = await store.list_due(now)
            return [
                replace(j, schedule=_ExplodingSchedule()) if j.id == bad.id else j for j in jobs
            ]

    claimed = await tick(Wrapped(), clock)

    assert [c.job.id for c in claimed] == [good.id]
    assert "TOP-SECRET-PROMPT" not in caplog.text
