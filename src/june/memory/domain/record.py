"""Fields and rules shared by every memory record (Fact and Episode): schema v2."""

import math
from dataclasses import dataclass
from datetime import UTC, datetime
from enum import StrEnum
from typing import Protocol

from june.shared import DomainError
from june.shared.helpers import require_text, require_utc

DEFAULT_IMPORTANCE = 0.5
DEFAULT_CONFIDENCE = 1.0
LEGACY_SESSION_ID = "legacy"
UNIT_MIN = 0.0
UNIT_MAX = 1.0
SIGNED_MIN = -1.0
SIGNED_MAX = 1.0
# Stands for "not given": `resolve_last_accessed` replaces it with `created_at`.
UNSET_LAST_ACCESSED = datetime.min.replace(tzinfo=UTC)


class MemoryType(StrEnum):
    FACT = "fact"
    PREFERENCE = "preference"
    EVENT = "event"
    RELATIONSHIP_EVENT = "relationship_event"
    LESSON = "lesson"


def require_range(value: float, label: str, low: float, high: float) -> None:
    """Raise `DomainError` unless `value` is a real number within [low, high]."""
    if isinstance(value, bool) or not isinstance(value, int | float):
        raise DomainError(f"{label} must be a number")
    if not math.isfinite(value) or not low <= value <= high:
        raise DomainError(f"{label} must be within [{low:g}, {high:g}]")


@dataclass(frozen=True, slots=True)
class Affect:
    """How a memory felt: valence, arousal and the change in rapport it caused."""

    valence: float
    arousal: float
    rapport_delta: float

    def __post_init__(self) -> None:
        require_range(self.valence, "valence", SIGNED_MIN, SIGNED_MAX)
        require_range(self.arousal, "arousal", UNIT_MIN, UNIT_MAX)
        require_range(self.rapport_delta, "rapport_delta", SIGNED_MIN, SIGNED_MAX)


def resolve_last_accessed(last_accessed: datetime, created_at: datetime) -> datetime:
    """A record never read yet was last accessed when it was created."""
    return created_at if last_accessed == UNSET_LAST_ACCESSED else last_accessed


def _require_link(value: str | None, label: str, own_id: str) -> None:
    if value is None:
        return
    require_text(value, label)
    if value == own_id:
        raise DomainError(f"a record cannot name itself in {label}")


class RecordFields(Protocol):
    """The attributes `validate_record_fields` reads; Fact and Episode both have them."""

    @property
    def id(self) -> str: ...
    @property
    def session_id(self) -> str: ...
    @property
    def created_at(self) -> datetime: ...
    @property
    def last_accessed(self) -> datetime: ...
    @property
    def type(self) -> MemoryType: ...
    @property
    def importance(self) -> float: ...
    @property
    def confidence(self) -> float: ...
    @property
    def affect(self) -> Affect | None: ...
    @property
    def supersedes(self) -> str | None: ...
    @property
    def source_episode(self) -> str | None: ...


def validate_record_fields(record: RecordFields) -> None:
    """Check the schema v2 fields common to Fact and Episode (`user_id` is checked by the type)."""
    require_text(record.session_id, "session id")
    require_utc(record.last_accessed, "last_accessed")
    if record.last_accessed < record.created_at:
        raise DomainError("last_accessed must not be before created_at")
    if not isinstance(record.type, MemoryType):
        raise DomainError(f"invalid memory type: {record.type!r}")
    require_range(record.importance, "importance", UNIT_MIN, UNIT_MAX)
    require_range(record.confidence, "confidence", UNIT_MIN, UNIT_MAX)
    if record.affect is not None and not isinstance(record.affect, Affect):
        raise DomainError("affect must be an Affect")
    _require_link(record.supersedes, "supersedes", record.id)
    _require_link(record.source_episode, "source_episode", record.id)
