"""Schema v2 rules for Fact and Episode: pure, no I/O."""

from dataclasses import replace
from datetime import UTC, datetime, timedelta

import pytest

from june.memory.domain import (
    Affect,
    Episode,
    Fact,
    MemoryType,
    link_supersession,
)
from june.shared import DomainError

pytestmark = pytest.mark.unit

T0 = datetime(2026, 1, 1, 12, 0, tzinfo=UTC)


def make_fact(**overrides) -> Fact:
    values = {
        "id": "f1",
        "user_id": "u1",
        "text": "Likes tea",
        "source": "user",
        "created_at": T0,
        "session_id": "s1",
    }
    return Fact(**{**values, **overrides})


def make_episode(**overrides) -> Episode:
    values = {
        "id": "e1",
        "user_id": "u1",
        "summary": "Talked",
        "created_at": T0,
        "session_id": "s1",
    }
    return Episode(**{**values, **overrides})


@pytest.mark.parametrize("make", [make_fact, make_episode])
def test_defaults_for_new_records(make):
    record = make()

    assert record.type is MemoryType.FACT
    assert (record.importance, record.confidence) == (0.5, 1.0)
    assert (record.affect, record.supersedes, record.source_episode) == (None, None, None)
    assert record.last_accessed == record.created_at


def test_session_id_is_a_required_argument():
    with pytest.raises(TypeError):
        Fact(id="f", user_id="u1", text="t", source="s", created_at=T0)  # type: ignore[call-arg]
    with pytest.raises(TypeError):
        Episode(id="e", user_id="u1", summary="s", created_at=T0)  # type: ignore[call-arg]


@pytest.mark.parametrize("make", [make_fact, make_episode])
@pytest.mark.parametrize("field", ["user_id", "session_id"])
@pytest.mark.parametrize("value", ["", "   "])
def test_user_and_session_ids_must_not_be_blank(make, field, value):
    with pytest.raises(DomainError):
        make(**{field: value})


@pytest.mark.parametrize("make", [make_fact, make_episode])
@pytest.mark.parametrize("field", ["importance", "confidence"])
@pytest.mark.parametrize("value", [-0.01, 1.01, float("nan"), float("inf"), True, "0.5"])
def test_importance_and_confidence_stay_in_the_unit_range(make, field, value):
    with pytest.raises(DomainError):
        make(**{field: value})


@pytest.mark.parametrize("value", [0.0, 1.0])
def test_unit_range_bounds_are_accepted(value):
    record = make_fact(importance=value, confidence=value)

    assert (record.importance, record.confidence) == (value, value)


@pytest.mark.parametrize(
    ("valence", "arousal", "rapport"),
    [(-1.1, 0.5, 0.0), (1.1, 0.5, 0.0), (0.0, -0.1, 0.0), (0.0, 1.1, 0.0), (0, 0.5, 1.5)],
)
def test_affect_rejects_out_of_range_values(valence, arousal, rapport):
    with pytest.raises(DomainError):
        Affect(valence, arousal, rapport)


def test_affect_accepts_its_bounds_and_is_frozen():
    affect = Affect(-1.0, 1.0, 1.0)

    with pytest.raises(AttributeError):
        affect.valence = 0.0  # type: ignore[misc]
    assert make_fact(affect=affect).affect == affect


def test_memory_type_must_be_a_memory_type():
    with pytest.raises(DomainError):
        make_fact(type="gossip")
    assert make_episode(type=MemoryType.LESSON).type is MemoryType.LESSON


@pytest.mark.parametrize("make", [make_fact, make_episode])
@pytest.mark.parametrize("field", ["supersedes", "source_episode"])
def test_links_must_be_non_blank_and_not_the_record_itself(make, field):
    own_id = make().id
    with pytest.raises(DomainError):
        make(**{field: own_id})
    with pytest.raises(DomainError):
        make(**{field: " "})
    assert getattr(make(**{field: "other"}), field) == "other"


def test_superseded_by_cannot_name_the_fact_itself():
    with pytest.raises(DomainError):
        make_fact(superseded_by="f1")


@pytest.mark.parametrize("make", [make_fact, make_episode])
def test_last_accessed_cannot_precede_created_at(make):
    with pytest.raises(DomainError):
        make(last_accessed=T0 - timedelta(seconds=1))
    later = T0 + timedelta(days=1)
    assert make(last_accessed=later).last_accessed == later


@pytest.mark.parametrize("make", [make_fact, make_episode])
def test_last_accessed_must_be_utc(make):
    with pytest.raises(DomainError):
        make(last_accessed=datetime(2026, 2, 1))


def test_replace_keeps_a_later_last_accessed():
    later = T0 + timedelta(days=1)

    assert replace(make_fact(last_accessed=later), text="new").last_accessed == later


def test_link_supersession_points_at_the_newest_replaced_fact():
    older = make_fact(id="a")
    newer = make_fact(id="b", created_at=T0 + timedelta(days=1))

    linked = link_supersession(make_fact(id="c"), [older, newer])

    assert linked.supersedes == "b"


def test_link_supersession_records_a_single_link_when_several_facts_are_replaced():
    replaced = [
        make_fact(id=name, created_at=T0 + timedelta(days=day)) for day, name in enumerate("abc")
    ]

    linked = link_supersession(make_fact(id="d"), replaced)

    assert linked.supersedes == "c"


def test_link_supersession_without_replaced_facts_changes_nothing():
    fact = make_fact(id="c")

    assert link_supersession(fact, []) is fact
