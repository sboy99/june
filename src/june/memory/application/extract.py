"""Use case that decides, after a Turn, what is worth remembering.

One `Extractor` call proposes candidates from the last exchange and the similar active
records. The output is untrusted data: low-confidence candidates are dropped, the rest is
capped, and every write goes through Gate 3 (`sanitize`), either via the `MemoryRouter` or
the Fact supersede flow. A failure is retried once, then logged and dropped; it never raises.
"""

from collections import Counter
from dataclasses import dataclass, field

from june.memory.application.recall import Recall
from june.memory.application.remember import RememberFact
from june.memory.application.route import MemoryRouter
from june.memory.domain import (
    DEFAULT_CANDIDATE_SOURCE,
    MAX_CANDIDATES_PER_TURN,
    MIN_EXTRACT_CONFIDENCE,
    SIMILAR_LIMIT,
    Episode,
    ExtractedCandidate,
    ExtractionAction,
    Fact,
    MemoryCandidate,
    MemoryType,
)
from june.memory.ports import Exchange, Extractor, WriteGuard
from june.observability import content_digest, get_logger
from june.shared import AgentError, SafetyDenied

ATTEMPTS = 2
_SEMANTIC_TYPES = frozenset({MemoryType.FACT, MemoryType.PREFERENCE})
_REPLACING = frozenset({ExtractionAction.UPDATE, ExtractionAction.SUPERSEDE})
_log = get_logger(__name__)


@dataclass(frozen=True, slots=True)
class ExtractionResult:
    """Counts of what one extraction did, by action; `failed` is true when the model gave up."""

    applied: dict[str, int] = field(default_factory=dict)
    denied: int = 0
    errored: int = 0
    failed: bool = False


class MemoryExtractor:
    """Proposes candidates for one exchange and stores the ones that pass the checks."""

    def __init__(
        self,
        extractor: Extractor,
        recall: Recall,
        router: MemoryRouter,
        remember_fact: RememberFact,
        guard: WriteGuard,
    ) -> None:
        self._extractor = extractor
        self._recall = recall
        self._router = router
        self._remember_fact = remember_fact
        self._guard = guard

    async def execute(
        self, user_id: str, session_id: str, user_message: str, reply: str
    ) -> ExtractionResult:
        exchange = Exchange(user_message, reply)
        proposed = await self._propose_with_retry(user_id, exchange)
        if proposed is None:
            return ExtractionResult(failed=True)
        similar, candidates = proposed
        fact_ids = frozenset(item.id for item in similar if isinstance(item, Fact))
        kept = [
            candidate
            for candidate in candidates
            if candidate.action is not ExtractionAction.NOOP
            and candidate.confidence >= MIN_EXTRACT_CONFIDENCE
        ][:MAX_CANDIDATES_PER_TURN]
        applied: Counter[str] = Counter()
        denied = errored = 0
        for candidate in kept:
            try:
                await self._apply(candidate, user_id, session_id, fact_ids)
            except SafetyDenied:
                denied += 1
            except AgentError as exc:
                errored += 1
                _log.warning("memory.extract write failed: %s", exc.code)
            except Exception:
                errored += 1
                _log.exception("memory.extract write raised an unexpected exception")
            else:
                applied[candidate.action.value] += 1
        result = ExtractionResult(dict(applied), denied, errored)
        _log.info(
            "memory.extract",
            extra={
                "proposed": len(candidates),
                "applied": result.applied,
                "denied": denied,
                "errored": errored,
                **content_digest("exchange", user_message + reply),
            },
        )
        return result

    async def _propose_with_retry(
        self, user_id: str, exchange: Exchange
    ) -> tuple[list[Fact | Episode], list[ExtractedCandidate]] | None:
        for attempt in range(1, ATTEMPTS + 1):
            try:
                recalled = await self._recall.execute(
                    user_id, f"{exchange.user_message}\n{exchange.reply}", limit=SIMILAR_LIMIT
                )
                similar = [memory.item for memory in recalled]
                return similar, await self._extractor.propose(exchange, similar)
            except AgentError as exc:
                _log.warning("memory.extract attempt %d failed: %s", attempt, exc.code)
            except Exception:
                _log.exception("memory.extract attempt %d raised an unexpected exception", attempt)
        return None

    async def _apply(
        self,
        candidate: ExtractedCandidate,
        user_id: str,
        session_id: str,
        fact_ids: frozenset[str],
    ) -> None:
        target = candidate.target_id if candidate.target_id in fact_ids else None
        replaces = candidate.action in _REPLACING and candidate.type in _SEMANTIC_TYPES
        if replaces and (target is not None or candidate.profile_key is not None):
            text = await self._guard.sanitize(candidate.text)
            await self._remember_fact.execute(
                user_id,
                text,
                DEFAULT_CANDIDATE_SOURCE,
                candidate.profile_key,
                session_id=session_id,
                type=candidate.type,
                importance=candidate.importance,
                supersede_id=target,
            )
            return
        await self._router.execute(
            MemoryCandidate(
                user_id,
                candidate.text,
                candidate.type,
                session_id,
                importance=candidate.importance,
                profile_key=candidate.profile_key,
                affect=candidate.appraisal,
            )
        )
