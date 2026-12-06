import math
from dataclasses import replace
from datetime import timedelta

import pytest

from june.memory.domain import (
    AffectDynamics,
    AffectEvent,
    AffectSnapshot,
    AppraisalRule,
    AppraisalTable,
    EventKind,
    Mood,
    PersonalityCore,
    RelationshipState,
    apply_event,
    decay_mood,
    default_appraisal_table,
    initial_snapshot,
)
from june.shared import DomainError
from tests.affect_support import CORE, DYNAMICS, HALF_LIFE, T0

pytestmark = pytest.mark.unit

HALF_LIFE_SECONDS = HALF_LIFE.total_seconds()
SETTLE_FACTOR = 0.1


def apply(snapshot, rule, now=T0, sources=("e1",), kind=EventKind.THANKED, dynamics=DYNAMICS):
    return apply_event(
        snapshot,
        rule,
        dynamics,
        now,
        event_id="ev",
        user_id="u1",
        session_id="s1",
        kind=kind,
        source_episodes=sources,
    )


def test_no_decay_without_elapsed_time():
    mood = Mood(-0.5, 0.9, T0)

    assert decay_mood(mood, CORE, HALF_LIFE_SECONDS, T0) == mood


def test_one_half_life_halves_the_distance_from_baseline():
    mood = Mood(0.7, 0.9, T0)

    decayed = decay_mood(mood, CORE, HALF_LIFE_SECONDS, T0 + HALF_LIFE)

    assert decayed.valence == pytest.approx(0.1 + 0.3)
    assert decayed.arousal == pytest.approx(0.3 + 0.3)


def test_mood_reaches_ten_percent_of_distance_after_half_life_times_log2_of_ten():
    mood = Mood(-0.9, 1.0, T0)
    settle = timedelta(seconds=HALF_LIFE_SECONDS * math.log2(10))

    decayed = decay_mood(mood, CORE, HALF_LIFE_SECONDS, T0 + settle)

    assert decayed.valence - 0.1 == pytest.approx((-0.9 - 0.1) * SETTLE_FACTOR)
    assert decayed.arousal - 0.3 == pytest.approx((1.0 - 0.3) * SETTLE_FACTOR)


def test_decay_never_runs_backwards_in_time():
    mood = Mood(0.7, 0.9, T0)

    assert decay_mood(mood, CORE, HALF_LIFE_SECONDS, T0 - HALF_LIFE) == mood


def test_an_event_adds_its_deltas_to_state_and_mood():
    snapshot = initial_snapshot(CORE, T0)
    rule = AppraisalRule(rapport=0.1, trust=0.05, valence=-0.2, arousal=0.2)

    updated, event = apply(snapshot, rule)

    assert updated.state.rapport == pytest.approx(0.4)
    assert updated.state.trust == pytest.approx(0.55)
    assert updated.mood.valence == pytest.approx(-0.1)
    assert updated.mood.arousal == pytest.approx(0.5)
    assert (event.rapport_delta, event.trust_delta) == (pytest.approx(0.1), pytest.approx(0.05))
    assert event.source_episodes == ("e1",)
    assert event.created_at == T0


def test_cap_clips_a_single_events_rapport_and_trust_change():
    snapshot = initial_snapshot(CORE, T0)

    _, up = apply(snapshot, AppraisalRule(rapport=0.9, trust=0.9))
    _, down = apply(snapshot, AppraisalRule(rapport=-0.9, trust=-0.9))

    assert (up.rapport_delta, up.trust_delta) == (pytest.approx(0.15), pytest.approx(0.10))
    assert (down.rapport_delta, down.trust_delta) == (pytest.approx(-0.15), pytest.approx(-0.10))


def test_state_and_mood_are_clamped_to_their_ranges():
    near_top = AffectSnapshot(RelationshipState(0.95, 0.02), Mood(0.95, 0.02, T0))
    rule = AppraisalRule(rapport=0.1, trust=-0.1, valence=0.5, arousal=-0.5)

    updated, event = apply(near_top, rule)

    assert (updated.state.rapport, updated.state.trust) == (1.0, 0.0)
    assert (updated.mood.valence, updated.mood.arousal) == (1.0, 0.0)
    assert event.rapport_delta == pytest.approx(0.05)
    assert event.trust_delta == pytest.approx(-0.02)


def test_the_event_decays_the_mood_to_now_before_applying():
    snapshot = AffectSnapshot(RelationshipState(0.3, 0.5), Mood(0.9, 0.3, T0))

    updated, _ = apply(snapshot, AppraisalRule(valence=0.1), now=T0 + HALF_LIFE)

    assert updated.mood.valence == pytest.approx(0.1 + 0.4 + 0.1)
    assert updated.mood.at == T0 + HALF_LIFE


def test_apply_event_does_not_mutate_its_inputs():
    snapshot = initial_snapshot(CORE, T0)
    before = replace(snapshot)

    apply(snapshot, AppraisalRule(rapport=0.1, valence=0.2))

    assert snapshot == before


def test_mood_time_never_moves_backwards_for_an_earlier_event_time():
    later = T0 + HALF_LIFE
    snapshot = initial_snapshot(CORE, later)

    updated, event = apply(snapshot, AppraisalRule(valence=0.2), now=T0)

    assert updated.mood.at == later
    assert event.created_at == T0


def test_an_event_without_a_source_episode_is_refused():
    with pytest.raises(DomainError):
        apply(initial_snapshot(CORE, T0), AppraisalRule(), sources=())


def test_a_blank_source_episode_id_is_refused():
    with pytest.raises(DomainError):
        apply(initial_snapshot(CORE, T0), AppraisalRule(), sources=(" ",))


def test_the_default_table_covers_every_event_kind():
    table = default_appraisal_table()

    assert all(table.rule_for(kind) for kind in EventKind)
    assert table.rule_for(EventKind.THANKED).rapport > 0
    assert table.rule_for(EventKind.RUDE).valence < 0


def test_a_table_missing_a_kind_is_refused():
    with pytest.raises(DomainError, match="thanked"):
        AppraisalTable({k: AppraisalRule() for k in EventKind if k is not EventKind.THANKED})


def test_a_table_cannot_be_changed_after_creation():
    rules = {k: AppraisalRule() for k in EventKind}
    table = AppraisalTable(rules)

    rules[EventKind.RUDE] = AppraisalRule(valence=-1.0)

    assert table.rule_for(EventKind.RUDE).valence == 0.0
    with pytest.raises(TypeError):
        table.rules[EventKind.RUDE] = AppraisalRule()  # type: ignore[index]


@pytest.mark.parametrize("field", ["rapport", "trust", "valence", "arousal"])
def test_a_rule_delta_outside_range_is_refused(field):
    with pytest.raises(DomainError):
        AppraisalRule(**{field: 1.5})


def test_value_types_validate_their_ranges():
    with pytest.raises(DomainError):
        RelationshipState(1.2, 0.5)
    with pytest.raises(DomainError):
        Mood(0.0, 1.5, T0)
    with pytest.raises(DomainError):
        Mood(0.0, 0.5, T0.replace(tzinfo=None))
    with pytest.raises(DomainError):
        PersonalityCore(0.1, 0.3, 0.3, 0.5, " ", "sha")
    with pytest.raises(DomainError):
        AffectDynamics(CORE, timedelta(0), 0.1, 0.1)
    with pytest.raises(DomainError):
        AffectDynamics(CORE, HALF_LIFE, 1.5, 0.1)


def test_an_event_validates_its_fields():
    good = dict(
        id="e",
        user_id="u",
        session_id="s",
        kind=EventKind.RUDE,
        rapport_delta=0.0,
        trust_delta=0.0,
        valence_delta=0.0,
        arousal_delta=0.0,
        source_episodes=("x",),
        created_at=T0,
    )
    AffectEvent(**good)
    with pytest.raises(DomainError):
        AffectEvent(**{**good, "kind": "rude"})
    with pytest.raises(DomainError):
        AffectEvent(**{**good, "id": ""})
