"""Pure memory rules. Time is always passed in; nothing here does I/O."""

import math
import sys
from collections.abc import Iterable
from dataclasses import dataclass, replace
from datetime import datetime, timedelta

from june.memory.domain.types import (
    Episode,
    EpisodeStatus,
    Fact,
    normalize_text,
)
from june.shared import DomainError
from june.shared.helpers import ZERO_DURATION

DEFAULT_HALF_LIFE = timedelta(days=30)
DEFAULT_EPISODE_RETENTION = timedelta(days=180)
DEFAULT_SUPERSEDED_GRACE = timedelta(days=30)
HALF_LIFE_BASE = 0.5
MIN_DECAY = sys.float_info.min


@dataclass(frozen=True, slots=True)
class RetentionPolicy:
    episode_retention: timedelta = DEFAULT_EPISODE_RETENTION
    superseded_grace: timedelta = DEFAULT_SUPERSEDED_GRACE

    def __post_init__(self) -> None:
        if self.episode_retention < ZERO_DURATION:
            raise DomainError("episode_retention must not be negative")
        if self.superseded_grace < ZERO_DURATION:
            raise DomainError("superseded_grace must not be negative")


def supersede(existing: Iterable[Fact], new: Fact) -> tuple[Fact, ...]:
    """Return the user's active facts replaced by `new`, marked superseded by it."""
    if new.profile_key is None:
        return ()
    key = normalize_text(new.profile_key)
    return tuple(
        fact.mark_superseded(new.id)
        for fact in existing
        if fact.id != new.id
        and fact.user_id == new.user_id
        and fact.is_active
        and fact.profile_key is not None
        and normalize_text(fact.profile_key) == key
    )


def link_supersession(new: Fact, superseded: Iterable[Fact]) -> Fact:
    """Return `new` pointing back (`supersedes`) at the newest fact it replaced, if any."""
    replaced = max(superseded, key=lambda fact: (fact.created_at, fact.id), default=None)
    return new if replaced is None else replace(new, supersedes=replaced.id)


def find_duplicate(existing: Iterable[Fact], candidate: Fact) -> Fact | None:
    """Return the active fact of the same user with the same normalized text."""
    text = normalize_text(candidate.text)
    for fact in existing:
        if (
            fact.user_id == candidate.user_id
            and fact.is_active
            and normalize_text(fact.text) == text
        ):
            return fact
    return None


def recency_decay(
    created_at: datetime, now: datetime, half_life: timedelta = DEFAULT_HALF_LIFE
) -> float:
    """Exponential half-life decay in (0, 1]; future-dated memories count as age zero."""
    if half_life <= ZERO_DURATION:
        raise DomainError("half_life must be positive")
    age = max(now - created_at, ZERO_DURATION)
    return max(float(HALF_LIFE_BASE ** (age / half_life)), MIN_DECAY)


def is_episode_expired(episode: Episode, now: datetime, policy: RetentionPolicy) -> bool:
    if episode.status is EpisodeStatus.PENDING:
        return False
    return now - episode.created_at > policy.episode_retention


def is_fact_purgeable(
    fact: Fact, superseded_at: datetime, now: datetime, policy: RetentionPolicy
) -> bool:
    """Only superseded facts are purgeable, after the grace period."""
    if fact.is_active:
        return False
    return now - superseded_at > policy.superseded_grace


@dataclass(frozen=True, slots=True)
class RecallWeights:
    """Relative weights of the relevance, recency and importance terms of the Recall score.

    Each weight is finite and not negative, and they are not all zero. `normalised`
    returns the weights scaled to sum to 1.
    """

    relevance: float = 0.6
    recency: float = 0.25
    importance: float = 0.15

    def __post_init__(self) -> None:
        values = (self.relevance, self.recency, self.importance)
        if not all(math.isfinite(value) and value >= 0.0 for value in values):
            raise DomainError("recall weights must be finite and not negative")
        if sum(values) <= 0.0:
            raise DomainError("recall weights must not all be zero")

    def normalised(self) -> "RecallWeights":
        total = self.relevance + self.recency + self.importance
        return RecallWeights(self.relevance / total, self.recency / total, self.importance / total)


def recall_score(
    relevance: float, recency: float, importance: float, weights: RecallWeights
) -> float:
    """Weighted mean of three terms, each clamped to [0, 1]; the result is in [0, 1]."""
    unit = (_clamp_unit(relevance), _clamp_unit(recency), _clamp_unit(importance))
    w = weights.normalised()
    return w.relevance * unit[0] + w.recency * unit[1] + w.importance * unit[2]


def _clamp_unit(value: float) -> float:
    return max(0.0, min(1.0, value))
