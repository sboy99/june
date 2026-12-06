"""Use case that sanitizes a candidate and sends it to a store by its Memory type."""

from june.memory.application.remember import RememberEpisode, RememberFact
from june.memory.domain import MemoryCandidate, MemoryType, RoutedMemory, StoreName
from june.memory.domain.record import UNIT_MAX, UNIT_MIN, require_range
from june.memory.ports import LegacyAffectRecorder, WriteGuard
from june.observability import content_digest, get_logger

_log = get_logger(__name__)
_SEMANTIC_TYPES = frozenset({MemoryType.FACT, MemoryType.PREFERENCE})


class MemoryRouter:
    """Gate 3 routing: redact secrets (denying poisoning), then store by Memory type.

    event and lesson go to episodic; fact and preference go to semantic at or above the
    Importance threshold and to episodic below it; relationship_event goes to the affect recorder.
    """

    def __init__(
        self,
        guard: WriteGuard,
        remember_fact: RememberFact,
        remember_episode: RememberEpisode,
        affect: LegacyAffectRecorder,
        *,
        importance_threshold: float,
    ) -> None:
        require_range(importance_threshold, "importance threshold", UNIT_MIN, UNIT_MAX)
        self._guard = guard
        self._remember_fact = remember_fact
        self._remember_episode = remember_episode
        self._affect = affect
        self._threshold = importance_threshold

    async def execute(self, candidate: MemoryCandidate) -> RoutedMemory:
        text = await self._guard.sanitize(candidate.text)
        store = self._choose_store(candidate)
        record_id = await self._store(store, candidate, text)
        routed = RoutedMemory(store, candidate.type, candidate.importance, record_id)
        _log.info(
            "memory.route",
            extra={
                "memory_type": routed.type.value,
                "store": routed.store,
                "importance": routed.importance,
                **content_digest("text", text),
            },
        )
        return routed

    def _choose_store(self, candidate: MemoryCandidate) -> StoreName:
        if candidate.type is MemoryType.RELATIONSHIP_EVENT:
            return "affect"
        if candidate.type in _SEMANTIC_TYPES and candidate.importance >= self._threshold:
            return "semantic"
        return "episodic"

    async def _store(self, store: StoreName, candidate: MemoryCandidate, text: str) -> str | None:
        if store == "affect":
            await self._affect.record(
                candidate.user_id, text, session_id=candidate.session_id, affect=candidate.affect
            )
            return None
        if store == "semantic":
            fact = await self._remember_fact.execute(
                candidate.user_id,
                text,
                candidate.source,
                candidate.profile_key,
                session_id=candidate.session_id,
                type=candidate.type,
                importance=candidate.importance,
            )
            return fact.id
        episode = await self._remember_episode.execute(
            candidate.user_id,
            text,
            session_id=candidate.session_id,
            type=candidate.type,
            importance=candidate.importance,
        )
        return episode.id
