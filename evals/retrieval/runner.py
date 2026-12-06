"""Run the recall set against vector-only and hybrid search and score both."""

import asyncio
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import get_args

from evals.retrieval.dataset import EXACT_CATEGORIES, Category, Query, RecallSet, build_recall_set
from june.memory import Embedder, IndexEntry, SearchFilter
from june.memory.adapters.hashing_embedder import HashingEmbedder
from june.memory.adapters.sqlite_index import SqliteVectorIndex
from june.memory.domain import Fact

USER_ID = "eval-user"
TOP_K = 5
DEPTH = 20
_CREATED = datetime(2026, 1, 1, tzinfo=UTC)
Ranker = Callable[[Query], Awaitable[list[str]]]


@dataclass(frozen=True, slots=True)
class Score:
    recall_at_5: float
    mrr: float
    queries: int


@dataclass(frozen=True, slots=True)
class Comparison:
    """Scores of one ranker on every query, on the exact-match subset and on paraphrases."""

    overall: Score
    exact: Score
    paraphrase: Score
    by_category: dict[str, Score]


def score(queries: list[Query], rankings: dict[str, list[str]]) -> Score:
    """Recall@5 and mean reciprocal rank (over the top `DEPTH`) of one ranker."""
    hits, reciprocal = 0, 0.0
    for query in queries:
        ranked = rankings[query.text]
        if query.gold_id in ranked[:TOP_K]:
            hits += 1
        if query.gold_id in ranked:
            reciprocal += 1.0 / (ranked.index(query.gold_id) + 1)
    total = len(queries)
    return Score(hits / total, reciprocal / total, total) if total else Score(0.0, 0.0, 0)


def compare(data: RecallSet, rankings: dict[str, list[str]]) -> Comparison:
    exact = [q for q in data.queries if q.category in EXACT_CATEGORIES]
    paraphrase = [q for q in data.queries if q.category == "paraphrase"]
    return Comparison(
        overall=score(list(data.queries), rankings),
        exact=score(exact, rankings),
        paraphrase=score(paraphrase, rankings),
        by_category={
            category: score([q for q in data.queries if q.category == category], rankings)
            for category in get_args(Category)
        },
    )


async def _load(index: SqliteVectorIndex, embedder: Embedder, data: RecallSet) -> None:
    vectors = await embedder.embed([r.text for r in data.records], role="document")
    entries = [
        IndexEntry(
            item=Fact(
                id=record.id,
                user_id=USER_ID,
                text=record.text,
                source="eval",
                created_at=_CREATED,
                session_id="eval",
            ),
            vector=vector,
            embedder=embedder.info,
        )
        for record, vector in zip(data.records, vectors, strict=True)
    ]
    await index.upsert(entries)


async def run_comparison() -> dict[str, Comparison]:
    """Return `{"vector-only": ..., "hybrid": ...}` on the built-in recall set."""
    data = build_recall_set()
    embedder = HashingEmbedder()
    index = SqliteVectorIndex(":memory:")
    try:
        await _load(index, embedder, data)
        vector_only: dict[str, list[str]] = {}
        hybrid: dict[str, list[str]] = {}
        for query in data.queries:
            [vector] = await embedder.embed([query.text], role="query")
            kwargs = {"limit": DEPTH, "embedder": embedder.info}
            hits = await index.search(USER_ID, vector, **kwargs)  # type: ignore[arg-type]
            vector_only[query.text] = [h.entry.id for h in hits]
            active = SearchFilter(active_only=True)
            fused = await index.hybrid_search(
                USER_ID,
                query.text,
                vector,
                filter=active,
                **kwargs,  # type: ignore[arg-type]
            )
            hybrid[query.text] = [h.entry.id for h in fused]
    finally:
        index.close()
    return {"vector-only": compare(data, vector_only), "hybrid": compare(data, hybrid)}


def format_table(results: dict[str, Comparison]) -> str:
    rows = ["| ranker | subset | queries | recall@5 | MRR |", "|---|---|---|---|---|"]
    for name, comparison in results.items():
        subsets = {
            "overall": comparison.overall,
            "exact (id+name+tool+error)": comparison.exact,
            **{f"  {c}": s for c, s in comparison.by_category.items()},
        }
        for subset, s in subsets.items():
            rows.append(f"| {name} | {subset} | {s.queries} | {s.recall_at_5:.3f} | {s.mrr:.3f} |")
    return "\n".join(rows)


def main() -> int:
    print(format_table(asyncio.run(run_comparison())))
    return 0
