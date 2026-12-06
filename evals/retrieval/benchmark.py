"""Opt-in latency benchmark: Recall at 100k records (`make bench-recall`).

Not part of `make check`.

Each `Recall.execute` also runs `VectorIndex.touch` on the returned records,
so the timing includes it.
"""

import argparse
import asyncio
import random
import statistics
import tempfile
import time
from collections.abc import Sequence
from datetime import UTC, datetime
from pathlib import Path

from june.memory import IndexEntry, Recall
from june.memory.adapters.hashing_embedder import HashingEmbedder
from june.memory.adapters.sqlite_index import SqliteVectorIndex
from june.memory.domain import Fact
from june.shared import SystemClock

USER_ID = "bench-user"
DEFAULT_RECORDS = 100_000
DEFAULT_QUERIES = 200
VOCABULARY = 5_000
WORDS_PER_RECORD = 12
BATCH = 1_000
# Recorded baseline p95 before recall scoring (.scratch/recall-scoring/spec.md) plus the
# 10% the spec allows; ADR 0028 replaces ADR 0027's absolute 50 ms for R1.2.
BASELINE_P95_MS = 48.1
P95_TOLERANCE = 1.10
P95_BUDGET_MS = BASELINE_P95_MS * P95_TOLERANCE
SEED = 20260101
_CREATED = datetime(2026, 1, 1, tzinfo=UTC)


def _text(rng: random.Random) -> str:
    return " ".join(f"w{rng.randrange(VOCABULARY)}" for _ in range(WORDS_PER_RECORD))


async def _fill(index: SqliteVectorIndex, embedder: HashingEmbedder, total: int) -> list[str]:
    rng = random.Random(SEED)
    texts: list[str] = []
    for start in range(0, total, BATCH):
        batch = [_text(rng) for _ in range(min(BATCH, total - start))]
        vectors = await embedder.embed(batch, role="document")
        entries = [
            IndexEntry(
                item=Fact(
                    id=f"f{start + i}",
                    user_id=USER_ID,
                    text=text,
                    source="bench",
                    created_at=_CREATED,
                    session_id="bench",
                ),
                vector=vector,
                embedder=embedder.info,
            )
            for i, (text, vector) in enumerate(zip(batch, vectors, strict=True))
        ]
        await index.upsert(entries)
        texts.extend(batch[:1])
    return texts


def percentile(values: Sequence[float], fraction: float) -> float:
    ordered = sorted(values)
    return ordered[min(len(ordered) - 1, int(len(ordered) * fraction))]


async def _assert_touched(index: SqliteVectorIndex, ids: set[str]) -> None:
    """Fail the run if recalled records kept their creation time as `last_accessed`."""
    if not ids:
        raise AssertionError("the benchmark recalled nothing, so touch was not exercised")
    for item_id in sorted(ids):
        stored = await index.get(USER_ID, item_id)
        if stored is None or stored.item.last_accessed <= _CREATED:
            raise AssertionError(f"recall did not move last_accessed for {item_id}")


async def run(records: int, queries: int) -> tuple[float, float]:
    """Return `(median_ms, p95_ms)` of `Recall.execute` over `queries` queries."""
    embedder = HashingEmbedder()
    with tempfile.TemporaryDirectory() as tmp:
        index = SqliteVectorIndex(Path(tmp) / "bench.db")
        try:
            started = time.perf_counter()
            await _fill(index, embedder, records)
            await index.optimize()  # the maintenance step a loaded index gets in production
            print(f"loaded {records} records in {time.perf_counter() - started:.1f}s")
            recall = Recall(index, embedder, SystemClock())
            rng = random.Random(SEED + 1)
            timings: list[float] = []
            recalled_ids: set[str] = set()
            for _ in range(queries):
                query = " ".join(f"w{rng.randrange(VOCABULARY)}" for _ in range(6))
                begin = time.perf_counter()
                found = await recall.execute(USER_ID, query)
                timings.append((time.perf_counter() - begin) * 1000)
                recalled_ids.update(memory.item.id for memory in found)
            await _assert_touched(index, recalled_ids)
        finally:
            index.close()
    return statistics.median(timings), percentile(timings, 0.95)


def main() -> int:
    parser = argparse.ArgumentParser(prog="python -m evals.retrieval.benchmark")
    parser.add_argument("--records", type=int, default=DEFAULT_RECORDS)
    parser.add_argument("--queries", type=int, default=DEFAULT_QUERIES)
    args = parser.parse_args()
    median_ms, p95_ms = asyncio.run(run(args.records, args.queries))
    verdict = "PASS" if p95_ms < P95_BUDGET_MS else "FAIL"
    print(
        f"recall median {median_ms:.1f} ms, p95 {p95_ms:.1f} ms "
        f"(budget {P95_BUDGET_MS:.1f} ms): {verdict}"
    )
    return 0 if verdict == "PASS" else 1


if __name__ == "__main__":
    raise SystemExit(main())
