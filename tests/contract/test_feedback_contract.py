"""One contract suite run against every `FeedbackRecorder` and `SkillStatsStore` adapter."""

from collections.abc import Callable
from datetime import UTC, datetime, timedelta
from pathlib import Path

import pytest

from june.memory import FeedbackKind, FeedbackRecorder, FeedbackSignal, SkillStatsStore
from june.memory.adapters.in_memory_feedback import (
    InMemoryFeedbackRecorder,
    InMemorySkillStatsStore,
)
from june.memory.adapters.sqlite_feedback import SqliteFeedbackRecorder, SqliteSkillStatsStore
from june.memory.adapters.sqlite_index import SqliteVectorIndex
from june.shared import PermanentAdapterError

pytestmark = pytest.mark.contract

T0 = datetime(2026, 1, 1, tzinfo=UTC)

RECORDERS: list[tuple[str, Callable[[Path], FeedbackRecorder]]] = [
    ("in_memory", lambda tmp: InMemoryFeedbackRecorder()),
    ("sqlite", lambda tmp: SqliteFeedbackRecorder(tmp / "memory.db")),
]
STATS: list[tuple[str, Callable[[Path], SkillStatsStore]]] = [
    ("in_memory", lambda tmp: InMemorySkillStatsStore()),
    ("sqlite", lambda tmp: SqliteSkillStatsStore(tmp / "memory.db")),
]


def sig(
    signal_id="f1", user="u1", session="s1", turn="t1", kind=FeedbackKind.THUMBS_DOWN, minutes=0
) -> FeedbackSignal:
    return FeedbackSignal(
        signal_id, kind, user, session, turn, T0 + timedelta(minutes=minutes), note="n"
    )


@pytest.fixture(params=[pytest.param(f, id=name) for name, f in RECORDERS])
def recorder(request: pytest.FixtureRequest, tmp_path: Path) -> FeedbackRecorder:
    return request.param(tmp_path)


@pytest.fixture(params=[pytest.param(f, id=name) for name, f in STATS])
def stats(request: pytest.FixtureRequest, tmp_path: Path) -> SkillStatsStore:
    return request.param(tmp_path)


async def test_a_recorded_signal_round_trips_with_every_field(recorder):
    saved = FeedbackSignal(
        "f1", FeedbackKind.CORRECTION, "u1", "s1", "t1", T0, episode_id="e1", note="no, Pune"
    )

    await recorder.record(saved)

    assert await recorder.list_for_turn("u1", "s1", "t1") == [saved]


@pytest.mark.parametrize("kind", list(FeedbackKind))
async def test_every_kind_is_stored_with_user_session_and_turn(recorder, kind):
    await recorder.record(sig(kind=kind))

    (stored,) = await recorder.list_for_session("u1", "s1")

    assert (stored.kind, stored.user_id, stored.session_id, stored.turn_id) == (
        kind,
        "u1",
        "s1",
        "t1",
    )


async def test_signals_come_oldest_first_and_scoped_to_the_turn(recorder):
    await recorder.record(sig("b", minutes=2))
    await recorder.record(sig("a", minutes=1))
    await recorder.record(sig("c", turn="t2", minutes=3))

    assert [s.id for s in await recorder.list_for_turn("u1", "s1", "t1")] == ["a", "b"]
    assert [s.id for s in await recorder.list_for_session("u1", "s1")] == ["a", "b", "c"]


async def test_another_user_never_sees_the_signals(recorder):
    await recorder.record(sig())

    assert await recorder.list_for_turn("u2", "s1", "t1") == []
    assert await recorder.list_for_session("u2", "s1") == []


async def test_recording_the_same_id_again_replaces_it(recorder):
    await recorder.record(sig(kind=FeedbackKind.THUMBS_DOWN))
    await recorder.record(sig(kind=FeedbackKind.THUMBS_UP))

    (stored,) = await recorder.list_for_session("u1", "s1")
    assert stored.kind is FeedbackKind.THUMBS_UP


async def test_blank_ids_are_rejected(recorder):
    with pytest.raises(PermanentAdapterError):
        await recorder.list_for_turn(" ", "s1", "t1")
    with pytest.raises(PermanentAdapterError):
        await recorder.list_for_turn("u1", "", "t1")
    with pytest.raises(PermanentAdapterError):
        await recorder.list_for_session("u1", " ")


async def test_an_unknown_skill_has_no_uses_and_no_rate(stats):
    got = await stats.get("nothing")

    assert (got.uses, got.successes, got.success_rate) == (0, 0, None)


async def test_outcomes_count_uses_and_successes(stats):
    await stats.record_outcome("weather", True)
    await stats.record_outcome("weather", False)
    await stats.record_outcome("weather", False)
    await stats.record_outcome("other", True)

    got = await stats.get("weather")

    assert (got.uses, got.successes) == (3, 1)
    assert got.success_rate == pytest.approx(1 / 3)
    assert (await stats.get("other")).success_rate == 1.0


async def test_a_blank_skill_name_is_rejected(stats):
    with pytest.raises(PermanentAdapterError):
        await stats.record_outcome(" ", True)
    with pytest.raises(PermanentAdapterError):
        await stats.get("")


async def test_sqlite_data_survives_reopening_and_shares_the_memory_database(tmp_path):
    path = tmp_path / "memory.db"
    first = SqliteFeedbackRecorder(path)
    await first.record(sig())
    first.close()
    SqliteVectorIndex(path).close()  # the index migration opens the same file

    reopened = SqliteFeedbackRecorder(path)

    assert [s.id for s in await reopened.list_for_session("u1", "s1")] == ["f1"]
