"""Use case that finds the memories most relevant to a query."""

from dataclasses import dataclass
from datetime import datetime, timedelta

from june.memory.domain import (
    DEFAULT_HALF_LIFE,
    DEFAULT_IMPORTANCE,
    MAX_RRF_SCORE,
    Episode,
    Fact,
    RecallWeights,
    recall_score,
    recency_decay,
)
from june.memory.ports import Embedder, EntryKind, HybridHit, SearchFilter, VectorIndex
from june.observability import get_logger
from june.shared import AdapterError, Clock, DomainError
from june.shared.helpers import require_text

DEFAULT_RECALL_LIMIT = 5
DEFAULT_CANDIDATE_MULTIPLIER = 4
_log = get_logger(__name__)


@dataclass(frozen=True, slots=True)
class RecalledMemory:
    """A recalled item with its cosine `similarity`, `recency` and `importance` terms and `score`.

    `similarity` is information only. `recency` is the decay from the last time the
    memory was accessed. `score` is the combined Recall score in [0, 1]: a weighted
    mean of normalised relevance, `recency` and `importance`.
    """

    item: Fact | Episode
    similarity: float
    recency: float
    score: float
    importance: float = DEFAULT_IMPORTANCE


class Recall:
    """Rank memories by relevance, recency and importance, and mark the returned ones accessed."""

    def __init__(
        self,
        index: VectorIndex,
        embedder: Embedder,
        clock: Clock,
        half_life: timedelta = DEFAULT_HALF_LIFE,
        candidate_multiplier: int = DEFAULT_CANDIDATE_MULTIPLIER,
        weights: RecallWeights | None = None,
    ) -> None:
        if candidate_multiplier < 1:
            raise DomainError("candidate_multiplier must be at least 1")
        self._index = index
        self._embedder = embedder
        self._clock = clock
        self._half_life = half_life
        self._candidate_multiplier = candidate_multiplier
        self._weights = (weights or RecallWeights()).normalised()

    async def execute(
        self,
        user_id: str,
        query: str,
        *,
        limit: int = DEFAULT_RECALL_LIMIT,
        kind: EntryKind | None = None,
        min_similarity: float = 0.0,
        include_superseded: bool = False,
        touch: bool = True,
    ) -> list[RecalledMemory]:
        require_text(user_id, "user id")
        require_text(query, "query")
        if limit < 1:
            raise DomainError("limit must be at least 1")
        [vector] = await self._embedder.embed([query], role="query")
        hits = await self._index.hybrid_search(
            user_id,
            query,
            vector,
            limit=limit * self._candidate_multiplier,
            filter=SearchFilter(kind=kind, active_only=not include_superseded),
            embedder=self._embedder.info,
        )
        now = self._clock.now()
        memories = [
            self._rank(hit, now)
            for hit in hits
            if hit.fts_strict or hit.similarity > min_similarity
        ]
        memories.sort(key=lambda memory: (-memory.score, memory.item.id))
        top = memories[:limit]
        if touch:
            await self._touch(user_id, [memory.item.id for memory in top], now)
        return top

    def _rank(self, hit: HybridHit, now: datetime) -> RecalledMemory:
        item = hit.entry.item
        recency = recency_decay(item.last_accessed, now, self._half_life)
        relevance = min(hit.score / MAX_RRF_SCORE, 1.0)
        return RecalledMemory(
            item=item,
            similarity=hit.similarity,
            recency=recency,
            score=recall_score(relevance, recency, item.importance, self._weights),
            importance=item.importance,
        )

    async def _touch(self, user_id: str, ids: list[str], now: datetime) -> None:
        if not ids:
            return
        try:
            await self._index.touch(user_id, ids, now)
        except AdapterError as exc:
            _log.warning("recall could not update last accessed", exc_info=exc)
