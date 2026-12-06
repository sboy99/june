"""Pure rules of the affect store: mood decay and applying one appraised event."""

from dataclasses import replace
from datetime import datetime

from june.memory.domain.affect import (
    AffectDynamics,
    AffectEvent,
    AffectSnapshot,
    AppraisalRule,
    EventKind,
    Mood,
    PersonalityCore,
    RelationshipState,
)
from june.memory.domain.record import SIGNED_MAX, SIGNED_MIN, UNIT_MAX, UNIT_MIN

HALF = 0.5


def _clamp(value: float, low: float, high: float) -> float:
    return max(low, min(high, value))


def initial_snapshot(core: PersonalityCore, now: datetime) -> AffectSnapshot:
    """What a user with no events has: the core's starting state and a mood at baseline."""
    return AffectSnapshot(
        RelationshipState(core.initial_rapport, core.initial_trust),
        Mood(core.baseline_valence, core.baseline_arousal, now),
    )


def decay_mood(mood: Mood, core: PersonalityCore, half_life_seconds: float, now: datetime) -> Mood:
    """Move `mood` toward the baseline: `baseline + (mood - baseline) * 0.5 ** (t / half_life)`.

    A `now` that is not after `mood.at` leaves the mood unchanged. Returns a new Mood.
    """
    elapsed = (now - mood.at).total_seconds()
    if elapsed <= 0:
        return mood
    factor = HALF ** (elapsed / half_life_seconds)
    return Mood(
        core.baseline_valence + (mood.valence - core.baseline_valence) * factor,
        core.baseline_arousal + (mood.arousal - core.baseline_arousal) * factor,
        now,
    )


def decay_snapshot(
    snapshot: AffectSnapshot, dynamics: AffectDynamics, now: datetime
) -> AffectSnapshot:
    """The snapshot with its mood decayed to `now`; the relationship state does not decay."""
    half_life = dynamics.mood_half_life.total_seconds()
    return replace(snapshot, mood=decay_mood(snapshot.mood, dynamics.core, half_life, now))


def apply_event(
    snapshot: AffectSnapshot,
    rule: AppraisalRule,
    dynamics: AffectDynamics,
    now: datetime,
    *,
    event_id: str,
    user_id: str,
    session_id: str,
    kind: EventKind,
    source_episodes: tuple[str, ...],
) -> tuple[AffectSnapshot, AffectEvent]:
    """Decay the mood to `now`, add the rule, cap rapport and trust per event, clamp to range.

    Returns the new snapshot and the event holding the deltas actually applied (after the
    cap and the clamp, measured from the decayed mood). The new mood time is the later of
    `now` and the stored mood time, so it never moves backwards. Never changes its inputs.
    """
    decayed = decay_snapshot(snapshot, dynamics, now)
    rapport = _step(decayed.state.rapport, rule.rapport, dynamics.rapport_cap)
    trust = _step(decayed.state.trust, rule.trust, dynamics.trust_cap)
    valence = _clamp(decayed.mood.valence + rule.valence, SIGNED_MIN, SIGNED_MAX)
    arousal = _clamp(decayed.mood.arousal + rule.arousal, UNIT_MIN, UNIT_MAX)
    event = AffectEvent(
        id=event_id,
        user_id=user_id,
        session_id=session_id,
        kind=kind,
        rapport_delta=rapport - decayed.state.rapport,
        trust_delta=trust - decayed.state.trust,
        valence_delta=valence - decayed.mood.valence,
        arousal_delta=arousal - decayed.mood.arousal,
        source_episodes=source_episodes,
        created_at=now,
    )
    mood_at = max(now, snapshot.mood.at)
    updated = AffectSnapshot(RelationshipState(rapport, trust), Mood(valence, arousal, mood_at))
    return updated, event


def _step(value: float, delta: float, cap: float) -> float:
    return _clamp(value + _clamp(delta, -cap, cap), UNIT_MIN, UNIT_MAX)
