"""One contract suite run against every `AffectStore` adapter (SHIP-518)."""

from collections.abc import Callable
from datetime import timedelta
from pathlib import Path

import pytest

from june.memory import AffectStore, EventKind
from june.memory.adapters.in_memory_affect_store import InMemoryAffectStore
from june.memory.adapters.sqlite_affect_store import SqliteAffectStore
from june.shared import FixedClock, PermanentAdapterError
from tests.affect_support import CORE, DYNAMICS, HALF_LIFE, T0, TABLE, SeqIds

pytestmark = pytest.mark.contract

Factory = Callable[[Path, FixedClock], AffectStore]

FACTORIES: list[tuple[str, Factory]] = [
    ("in_memory", lambda tmp, clock: InMemoryAffectStore(DYNAMICS, TABLE, clock, SeqIds())),
    (
        "sqlite",
        lambda tmp, clock: SqliteAffectStore(tmp / "affect.db", DYNAMICS, TABLE, clock, SeqIds()),
    ),
]


@pytest.fixture
def clock() -> FixedClock:
    return FixedClock(T0)


@pytest.fixture(params=[pytest.param(f, id=name) for name, f in FACTORIES])
def store(request: pytest.FixtureRequest, tmp_path: Path, clock: FixedClock) -> AffectStore:
    return request.param(tmp_path, clock)


async def test_unknown_user_gets_the_cores_initial_state(store):
    snap = await store.snapshot("nobody", T0)

    assert (snap.state.rapport, snap.state.trust) == (CORE.initial_rapport, CORE.initial_trust)
    assert (snap.mood.valence, snap.mood.arousal) == (CORE.baseline_valence, CORE.baseline_arousal)


async def test_record_then_snapshot_shows_the_change_and_returns_the_event(store):
    event = await store.record("u1", EventKind.THANKED, session_id="s1", source_episodes=("e1",))
    snap = await store.snapshot("u1", T0)

    rule = TABLE.rule_for(EventKind.THANKED)
    assert event.kind is EventKind.THANKED
    assert event.source_episodes == ("e1",)
    assert snap.state.rapport == pytest.approx(CORE.initial_rapport + rule.rapport)
    assert snap.mood.valence == pytest.approx(CORE.baseline_valence + rule.valence)


async def test_a_later_snapshot_decays_the_mood_but_not_the_state(store):
    await store.record("u1", EventKind.RUDE, session_id="s1", source_episodes=("e1",))
    now = await store.snapshot("u1", T0)

    later = await store.snapshot("u1", T0 + HALF_LIFE)

    distance_now = abs(now.mood.valence - CORE.baseline_valence)
    assert abs(later.mood.valence - CORE.baseline_valence) == pytest.approx(distance_now / 2)
    assert later.state == now.state


async def test_snapshot_does_not_change_stored_state(store):
    await store.record("u1", EventKind.RUDE, session_id="s1", source_episodes=("e1",))

    await store.snapshot("u1", T0 + timedelta(days=3))

    assert await store.snapshot("u1", T0) == await store.snapshot("u1", T0)
    assert len(await store.history("u1", 10)) == 1


async def test_history_is_newest_first_with_links_and_respects_limit(store, clock):
    for n, kind in enumerate([EventKind.THANKED, EventKind.RUDE, EventKind.PRAISED]):
        clock.advance(timedelta(minutes=1))
        await store.record("u1", kind, session_id="s1", source_episodes=(f"ep{n}",))

    events = await store.history("u1", 10)

    assert [e.kind for e in events] == [EventKind.PRAISED, EventKind.RUDE, EventKind.THANKED]
    assert [e.source_episodes for e in events] == [("ep2",), ("ep1",), ("ep0",)]
    assert [e.kind for e in await store.history("u1", 2)] == [EventKind.PRAISED, EventKind.RUDE]
    assert await store.history("u1", 0) == ()


async def test_users_are_isolated(store):
    await store.record("u1", EventKind.THREATENED, session_id="s1", source_episodes=("e1",))

    other = await store.snapshot("u2", T0)

    assert other.state.rapport == CORE.initial_rapport
    assert await store.history("u2", 10) == ()


async def test_one_event_cannot_move_rapport_past_the_cap(store):
    await store.record("u1", EventKind.THREATENED, session_id="s1", source_episodes=("e1",))

    snap = await store.snapshot("u1", T0)

    assert CORE.initial_rapport - snap.state.rapport <= DYNAMICS.rapport_cap + 1e-9
    assert CORE.initial_trust - snap.state.trust <= DYNAMICS.trust_cap + 1e-9


async def test_record_without_a_source_episode_raises_and_writes_nothing(store):
    with pytest.raises(PermanentAdapterError):
        await store.record("u1", EventKind.THANKED, session_id="s1", source_episodes=())

    assert await store.history("u1", 10) == ()
