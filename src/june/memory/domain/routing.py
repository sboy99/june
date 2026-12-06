"""Value types of Gate 3 routing: a candidate to store and where it went."""

from dataclasses import dataclass
from typing import Literal

from june.memory.domain.record import (
    DEFAULT_IMPORTANCE,
    UNIT_MAX,
    UNIT_MIN,
    Affect,
    MemoryType,
    require_range,
)
from june.shared import DomainError
from june.shared.helpers import require_text

StoreName = Literal["semantic", "episodic", "affect"]
DEFAULT_CANDIDATE_SOURCE = "extractor"


@dataclass(frozen=True, slots=True)
class MemoryCandidate:
    """Text proposed for storage, with the Memory type and Importance chosen for it."""

    user_id: str
    text: str
    type: MemoryType
    session_id: str
    importance: float = DEFAULT_IMPORTANCE
    source: str = DEFAULT_CANDIDATE_SOURCE
    profile_key: str | None = None
    affect: Affect | None = None

    def __post_init__(self) -> None:
        require_text(self.user_id, "candidate user id")
        require_text(self.text, "candidate text")
        require_text(self.session_id, "candidate session id")
        require_text(self.source, "candidate source")
        if not isinstance(self.type, MemoryType):
            raise DomainError(f"invalid memory type: {self.type!r}")
        require_range(self.importance, "importance", UNIT_MIN, UNIT_MAX)


@dataclass(frozen=True, slots=True)
class RoutedMemory:
    """Where a candidate went. `record_id` is None for the affect store (it keeps no record id)."""

    store: StoreName
    type: MemoryType
    importance: float
    record_id: str | None
