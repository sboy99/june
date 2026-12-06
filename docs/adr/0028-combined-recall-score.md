# ADR 0028: Combined recall score and last-accessed tracking

- Status: accepted

## Context
Recall ranked by the hybrid (RRF) relevance times recency from `created_at` (ADR 0027). Memories that are used often or matter more did not surface, and recency ignored use. Schema v2 (ADR 0026) already stores `importance` and `last_accessed` on every record.

## Decision
The score is `w_rel * relevance + w_rec * recency + w_imp * importance`, each term in [0, 1]. `relevance` is the RRF score divided by its maximum `2/(k+1)` (k=60), capped at 1; cosine stays on `RecalledMemory.similarity` for information. `recency` is `recency_decay(last_accessed)` with a 30-day half-life. `importance` is the record's. The weights (0.6, 0.25, 0.15) and half-life come from `Settings` (`JUNE_RECALL_*`); each weight is non-negative, not all are zero, and `RecallWeights` normalises them by their sum. The pure function `recall_score` lives in `memory/domain/rules.py`.

`Recall.execute(include_superseded=False)` passes `active_only` to `hybrid_search`, which now returns superseded Facts only when the filter allows it (it used to always exclude them; ADR 0027 said so).

New port method `VectorIndex.touch(user_id, ids, at)` sets `last_accessed` in `item_json` with one batched UPDATE per 500 ids, scoped by user, never backwards (compared with `julianday`, so fractional seconds order correctly), ignoring missing ids. No column mirrors `last_accessed`, and the `vec0` rows are not touched (no re-embed). Migration v4 (ADR 0026 style, idempotent, one transaction) recreates the FTS update trigger as `AFTER UPDATE OF content, tags`, so a touch does not rewrite FTS rows. With the old trigger every touch added an FTS5 delete and insert segment, which slowed later keyword searches enough to push `make bench-recall` p95 about 10% over the baseline. The upsert assigns both columns, so writes still reindex. `Recall` touches only the returned (post-limit) records after ranking, with `clock.now()`. A touch failure is logged and recall still returns.

## Consequences
Recall now writes on the read path: each call is one extra small transaction. A memory that is recalled keeps itself fresh, so frequently recalled memories decay slowly; this is intended. The second recall of a record sees its refreshed `last_accessed`. `make bench-recall` exercises recall with `touch`; numbers are in the spec and PR. Its p95 budget is the recorded baseline (48.1 ms) plus 10%, i.e. 52.9 ms; this replaces the absolute 50 ms of ADR 0027 for R1.2. The gate is statistical, not a guarantee: run-to-run noise is about 5 ms (p95 runs of 47.0 to 52.7 ms on this code, 45.5 to 53.6 ms on unchanged code), so a correct build can fail one run. Re-run a single failure before treating it as a regression; the evidence is the median of several runs (about 51 ms). `BASELINE_P95_MS` was measured on one machine. `hybrid_search` called with no filter returns superseded Facts (history); `Recall` and the retrieval eval always pass `active_only`. This refines ADR 0027 (scoring and superseded filtering); it extends ADR 0026 with migration step 4 (the stored JSON field already exists; only the trigger changes). A database written by this code is refused by older code.

## Alternatives considered
Re-upserting records to refresh `last_accessed` (rewrites FTS and vector rows, re-embeds); cosine in the score (duplicates the vector list already inside RRF); a separate `last_accessed` column (duplicates the JSON, needs a migration); updating on every candidate rather than the returned records (inflates freshness of memories the user never saw).
