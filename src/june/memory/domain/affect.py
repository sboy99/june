"""Value types of the affect store: personality core, relationship state, mood and events."""

from collections.abc import Mapping
from dataclasses import dataclass
from datetime import datetime, timedelta
from enum import StrEnum
from types import MappingProxyType

from june.memory.domain.record import (
    SIGNED_MAX,
    SIGNED_MIN,
    UNIT_MAX,
    UNIT_MIN,
    require_range,
)
from june.shared import DomainError
from june.shared.helpers import require_text, require_utc


class EventKind(StrEnum):
    """Closed list of relationship event kinds; the model names one, config maps it to deltas."""

    THANKED = "thanked"
    PRAISED = "praised"
    APOLOGISED = "apologised"
    SHARED_PERSONAL = "shared_personal"
    RUDE = "rude"
    DISMISSIVE = "dismissive"
    THREATENED = "threatened"


@dataclass(frozen=True, slots=True)
class AppraisalRule:
    """The deltas one event kind applies; rapport and trust deltas are capped per event."""

    rapport: float = 0.0
    trust: float = 0.0
    valence: float = 0.0
    arousal: float = 0.0

    def __post_init__(self) -> None:
        for value, label in (
            (self.rapport, "rapport delta"),
            (self.trust, "trust delta"),
            (self.valence, "valence delta"),
            (self.arousal, "arousal delta"),
        ):
            require_range(value, label, SIGNED_MIN, SIGNED_MAX)


@dataclass(frozen=True, slots=True)
class AppraisalTable:
    """Maps every `EventKind` to its `AppraisalRule`; complete, so each kind has a rule."""

    rules: Mapping[EventKind, AppraisalRule]

    def __post_init__(self) -> None:
        missing = [kind.value for kind in EventKind if kind not in self.rules]
        if missing:
            raise DomainError(f"appraisal table lacks event kinds: {', '.join(missing)}")
        if any(not isinstance(kind, EventKind) for kind in self.rules):
            raise DomainError("appraisal table keys must be event kinds")
        object.__setattr__(self, "rules", MappingProxyType(dict(self.rules)))

    def rule_for(self, kind: EventKind) -> AppraisalRule:
        return self.rules[kind]


@dataclass(frozen=True, slots=True)
class PersonalityCore:
    """Fixed traits of the agent: mood baseline, starting relationship and the persona identity.

    It has no write path: the agent builder creates it once from settings and the persona text.
    """

    baseline_valence: float
    baseline_arousal: float
    initial_rapport: float
    initial_trust: float
    persona_version: str
    persona_sha: str

    def __post_init__(self) -> None:
        require_range(self.baseline_valence, "baseline valence", SIGNED_MIN, SIGNED_MAX)
        require_range(self.baseline_arousal, "baseline arousal", UNIT_MIN, UNIT_MAX)
        require_range(self.initial_rapport, "initial rapport", UNIT_MIN, UNIT_MAX)
        require_range(self.initial_trust, "initial trust", UNIT_MIN, UNIT_MAX)
        require_text(self.persona_version, "persona version")
        require_text(self.persona_sha, "persona sha")


@dataclass(frozen=True, slots=True)
class AffectDynamics:
    """How state moves: the core, the mood half-life and the per-event caps on rapport and trust."""

    core: PersonalityCore
    mood_half_life: timedelta
    rapport_cap: float
    trust_cap: float

    def __post_init__(self) -> None:
        if self.mood_half_life <= timedelta(0):
            raise DomainError("mood half-life must be positive")
        require_range(self.rapport_cap, "rapport cap", UNIT_MIN, UNIT_MAX)
        require_range(self.trust_cap, "trust cap", UNIT_MIN, UNIT_MAX)


@dataclass(frozen=True, slots=True)
class RelationshipState:
    """Rapport and trust with one user, both in [0, 1]."""

    rapport: float
    trust: float

    def __post_init__(self) -> None:
        require_range(self.rapport, "rapport", UNIT_MIN, UNIT_MAX)
        require_range(self.trust, "trust", UNIT_MIN, UNIT_MAX)


@dataclass(frozen=True, slots=True)
class Mood:
    """Valence in [-1, 1] and arousal in [0, 1], as of `at`."""

    valence: float
    arousal: float
    at: datetime

    def __post_init__(self) -> None:
        require_range(self.valence, "valence", SIGNED_MIN, SIGNED_MAX)
        require_range(self.arousal, "arousal", UNIT_MIN, UNIT_MAX)
        require_utc(self.at, "mood time")


@dataclass(frozen=True, slots=True)
class AffectSnapshot:
    """Relationship state and the mood (decayed to the time it was read)."""

    state: RelationshipState
    mood: Mood


@dataclass(frozen=True, slots=True)
class AffectEvent:
    """One state change: the deltas actually applied and the Episodes that caused it."""

    id: str
    user_id: str
    session_id: str
    kind: EventKind
    rapport_delta: float
    trust_delta: float
    valence_delta: float
    arousal_delta: float
    source_episodes: tuple[str, ...]
    created_at: datetime

    def __post_init__(self) -> None:
        require_text(self.id, "affect event id")
        require_text(self.user_id, "affect event user id")
        require_text(self.session_id, "affect event session id")
        if not isinstance(self.kind, EventKind):
            raise DomainError(f"invalid event kind: {self.kind!r}")
        for value, label in (
            (self.rapport_delta, "rapport delta"),
            (self.trust_delta, "trust delta"),
            (self.valence_delta, "valence delta"),
            (self.arousal_delta, "arousal delta"),
        ):
            require_range(value, label, -2 * UNIT_MAX, 2 * UNIT_MAX)
        if not self.source_episodes:
            raise DomainError("an affect event needs at least one source episode")
        for episode_id in self.source_episodes:
            require_text(episode_id, "source episode id")
        require_utc(self.created_at, "affect event time")
