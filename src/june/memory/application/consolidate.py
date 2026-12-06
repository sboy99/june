"""Use cases that turn conversations into episodes and episodes into facts."""

import asyncio
from collections.abc import Sequence
from dataclasses import dataclass, replace

from june.memory.application.remember import RememberEpisode, RememberFact
from june.memory.domain import Episode, EpisodeStatus, Fact
from june.memory.ports import IndexEntry, SearchFilter, Summarizer, TranscriptTurn, VectorIndex
from june.observability.redaction import redact_text
from june.shared import DomainError, SafetyDenied
from june.shared.helpers import require_text

CONSOLIDATION_SOURCE = "consolidation"
_PENDING_EPISODES = SearchFilter(kind="episode", episode_status=EpisodeStatus.PENDING)
_ACTIVE_FACTS = SearchFilter(kind="fact", active_only=True)
MAX_KNOWN_FACTS = 100
MAX_BATCH_CHARS = 8000
# Per-episode formatting a summarizer adds around each summary (bullet and newline).
EPISODE_OVERHEAD_CHARS = 3


@dataclass(frozen=True, slots=True)
class ConsolidationResult:
    """What one consolidation run did; candidates that were secret or already known are skipped."""

    episodes_consolidated: int
    facts_stored: int
    facts_skipped: int


def contains_secret(text: str) -> bool:
    """Whether the text holds a secret-shaped substring (same patterns as log redaction)."""
    return redact_text(text) != text


class RememberConversation:
    """Summarize transcript turns and store the summary as a pending episode."""

    def __init__(self, summarizer: Summarizer, remember_episode: RememberEpisode) -> None:
        self._summarizer = summarizer
        self._remember_episode = remember_episode

    async def execute(
        self, user_id: str, turns: Sequence[TranscriptTurn], *, session_id: str
    ) -> Episode:
        require_text(user_id, "user id")
        require_text(session_id, "session id")
        if not turns:
            raise DomainError("a conversation needs at least one turn")
        summary = await self._summarizer.summarize(turns)
        return await self._remember_episode.execute(user_id, summary, session_id=session_id)


class Consolidate:
    """Distill a user's pending episodes into facts, then mark the episodes consolidated.

    Runs are serialized per user by an in-process lock. Pending episodes are split into
    batches whose summaries fit `max_batch_chars`, so no episode is cut off before the model
    sees it. Each batch is marked consolidated only after all its facts are stored: a failure
    leaves that batch and every later one pending, keeps earlier batches, and a rerun dedupes.
    """

    def __init__(
        self,
        index: VectorIndex,
        summarizer: Summarizer,
        remember_fact: RememberFact,
        max_batch_chars: int = MAX_BATCH_CHARS,
    ) -> None:
        if max_batch_chars < 1:
            raise DomainError("max_batch_chars must be at least 1")
        self._index = index
        self._summarizer = summarizer
        self._remember_fact = remember_fact
        self._max_batch_chars = max_batch_chars
        self._locks: dict[str, asyncio.Lock] = {}

    async def pending_count(self, user_id: str) -> int:
        """How many of the user's Episodes still wait for consolidation."""
        require_text(user_id, "user id")
        return len(await self._index.list(user_id, _PENDING_EPISODES))

    async def execute(self, user_id: str) -> ConsolidationResult:
        require_text(user_id, "user id")
        lock = self._locks.setdefault(user_id, asyncio.Lock())
        async with lock:
            return await self._consolidate(user_id)

    async def _consolidate(self, user_id: str) -> ConsolidationResult:
        pending = await self._index.list(user_id, _PENDING_EPISODES)
        consolidated = stored = skipped = 0
        for batch in _batches(pending, self._max_batch_chars):
            batch_stored, batch_skipped = await self._consolidate_batch(user_id, batch)
            consolidated += len(batch)
            stored += batch_stored
            skipped += batch_skipped
        return ConsolidationResult(consolidated, stored, skipped)

    async def _consolidate_batch(
        self, user_id: str, batch: Sequence[IndexEntry]
    ) -> tuple[int, int]:
        episodes = [entry.item for entry in batch if isinstance(entry.item, Episode)]
        active = await self._index.list(user_id, _ACTIVE_FACTS)
        known = {entry.id for entry in active}
        candidates = await self._summarizer.distill(episodes, _newest_facts(active))
        session_id = _newest_session_id(episodes)
        stored = skipped = 0
        for candidate in candidates:
            if contains_secret(candidate.text):
                skipped += 1
                continue
            try:
                fact = await self._remember_fact.execute(
                    user_id,
                    candidate.text,
                    CONSOLIDATION_SOURCE,
                    candidate.profile_key,
                    session_id=session_id,
                )
            except SafetyDenied:
                skipped += 1
                continue
            if _is_new(fact, known):
                known.add(fact.id)
                stored += 1
            else:
                skipped += 1
        await self._index.upsert([_consolidated(entry) for entry in batch])
        return stored, skipped


def _batches(entries: Sequence[IndexEntry], limit: int) -> list[list[IndexEntry]]:
    """Group entries in order; a batch holds up to `limit` chars, and at least one entry."""
    batches: list[list[IndexEntry]] = []
    size = 0
    for entry in entries:
        item = entry.item
        length = len(item.summary) + EPISODE_OVERHEAD_CHARS if isinstance(item, Episode) else 0
        if batches and size + length <= limit:
            batches[-1].append(entry)
            size += length
        else:
            batches.append([entry])
            size = length
    return batches


def _newest_session_id(episodes: Sequence[Episode]) -> str:
    """The Session of the newest Episode: the facts distilled from a batch belong to it."""
    return max(episodes, key=lambda episode: (episode.created_at, episode.id)).session_id


def _newest_facts(entries: Sequence[IndexEntry]) -> list[Fact]:
    facts = [entry.item for entry in entries if isinstance(entry.item, Fact)]
    facts.sort(key=lambda fact: fact.created_at, reverse=True)
    return facts[:MAX_KNOWN_FACTS]


def _is_new(fact: Fact, known: set[str]) -> bool:
    return fact.id not in known


def _consolidated(entry: IndexEntry) -> IndexEntry:
    episode = entry.item
    assert isinstance(episode, Episode)
    return replace(entry, item=episode.mark_consolidated())
