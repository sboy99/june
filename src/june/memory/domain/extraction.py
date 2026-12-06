"""Value types of automatic extraction: what the model proposes after a Turn."""

from dataclasses import dataclass
from enum import StrEnum

from june.memory.domain.record import (
    DEFAULT_CONFIDENCE,
    DEFAULT_IMPORTANCE,
    UNIT_MAX,
    UNIT_MIN,
    Affect,
    MemoryType,
    require_range,
)
from june.shared import DomainError
from june.shared.helpers import require_text

MIN_EXTRACT_CONFIDENCE = 0.5
MAX_CANDIDATES_PER_TURN = 5
SIMILAR_LIMIT = 5


class ExtractionAction(StrEnum):
    ADD = "add"
    UPDATE = "update"
    SUPERSEDE = "supersede"
    NOOP = "noop"


@dataclass(frozen=True, slots=True)
class ExtractedCandidate:
    """One proposal from the model; untrusted until it passes validation and Gate 3.

    `text` may be blank only for NOOP. `target_id` names a similar record the model
    wants to replace; `appraisal` is the Affect of a relationship_event.
    """

    action: ExtractionAction
    type: MemoryType = MemoryType.FACT
    text: str = ""
    importance: float = DEFAULT_IMPORTANCE
    confidence: float = DEFAULT_CONFIDENCE
    profile_key: str | None = None
    target_id: str | None = None
    appraisal: Affect | None = None

    def __post_init__(self) -> None:
        if not isinstance(self.action, ExtractionAction):
            raise DomainError(f"invalid extraction action: {self.action!r}")
        if not isinstance(self.type, MemoryType):
            raise DomainError(f"invalid memory type: {self.type!r}")
        if self.action is not ExtractionAction.NOOP:
            require_text(self.text, "extracted text")
        require_range(self.importance, "importance", UNIT_MIN, UNIT_MAX)
        require_range(self.confidence, "confidence", UNIT_MIN, UNIT_MAX)
        for value, label in ((self.profile_key, "profile key"), (self.target_id, "target id")):
            if value is not None:
                require_text(value, label)
