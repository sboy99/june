# Recall scoring: relevance + recency + importance

Source: Linear SHIP-516 (R1.2). Branch: `factory/SHIP-516-recall-scoring`. Blocked by SHIP-515 and SHIP-530 (both merged). Blocks SHIP-523 (R1.9) and SHIP-520 (R1.6).

## Goal
Recall ranks by one combined score so recent and important memories surface first, instead of hybrid relevance times recency.

## Scope
- Score = `w_rel * relevance + w_rec * recency_decay(last_accessed) + w_imp * importance`, each term in 0..1.
  - `relevance` = the hybrid RRF score divided by its maximum (`2/(k+1)`, k=60), clamped to 0..1. Cosine stays on `RecalledMemory.similarity` as information only.
  - `recency` = existing `recency_decay` computed from `last_accessed` (equals `created_at` for records never recalled).
  - `importance` = the record's `importance` (0..1, default 0.5). Facts and Episodes alike.
- Weights and half-life come from `Settings` (`JUNE_RECALL_WEIGHT_RELEVANCE=0.6`, `..._RECENCY=0.25`, `..._IMPORTANCE=0.15`, `JUNE_RECALL_HALF_LIFE_DAYS=30`). Each weight >= 0, not all zero; normalised by their sum. A pure domain function (`recall_score`) in `memory/domain/rules.py` computes the score; a frozen `RecallWeights` value object validates and normalises.
- `Recall.execute(..., include_superseded=False)`. Default: superseded Facts never returned. `True`: history included. `hybrid_search` can return superseded Facts only when the filter says so (today it always excludes them: `active_only=False` must now include them in the adapter, port docstring updated).
- New port method `VectorIndex.touch(user_id, ids, at)`: one batched UPDATE of `last_accessed` (in `item_json` and any column that mirrors it) for that user's ids. Never moves `last_accessed` backwards. Missing ids ignored. Does not fire FTS or vec writes beyond what the update trigger needs (no re-embed). Contract: scoped by `user_id`, idempotent, blank `user_id` raises `PermanentAdapterError`.
- `Recall` calls `touch` with `clock.now()` for the returned (post-limit) records only, after ranking. A `touch` failure is logged and does not fail recall.
- `agent.py` builds `Recall` with weights and half-life from settings. Context Builder unchanged (still takes `RecalledMemory`).
- Docs: glossary (Recall score, Importance, Last accessed; update Recalled memory and Recency decay), ARCHITECTURE status note, ADR 0028.
- The returned `RecalledMemory.score` is the combined score; `recency` is the recency term; add `importance` field.

## Non-goals
Learned or tuned weights; second-LLM re-ranking; skill retrieval changes; lifecycle job (R1.12); cosine in the score.

## Acceptance
- Unit tests: equal relevance + different recency: more recent first. Equal relevance + different importance: more important first. Weights from config change the order as expected.
- Superseded Facts never appear unless `include_superseded=True`.
- Recall updates `last_accessed` on returned records only; a second recall sees the refreshed value; `touch` contract test (user scoping, idempotent, no backward move, missing id).
- `make bench-recall` p95 at 100k records within 10% of the baseline measured on `main` before the change (recorded in the PR; the benchmark must exercise recall with `touch`).
- `make check` and `make arch` pass.

## Decisions
| Phase | Question | Answer | By | Why |
|---|---|---|---|---|
| Grill | Relevance signal | normalised RRF (cosine informational) | user | keeps SHIP-530 keyword signal |
| Grill | Recency source | `last_accessed` | user | as the issue states |
| Grill | History + write API | `include_superseded` flag + `VectorIndex.touch` batched UPDATE | user | avoids rewriting FTS/vec rows |
| Grill | Defaults block | approved as shown | user | |
| Grill | Weights | 0.6 / 0.25 / 0.15, normalised by sum | auto | defaults block |
| Grill | Half-life | 30 days, configurable | auto | defaults block |
| Grill | `min_similarity` | unchanged; strict keyword hits bypass | auto | defaults block |
| Grill | Candidate pool | `limit*4`, rescored after fusion | auto | defaults block |
| Spec | Tickets | 1 (port, adapter, scoring, config, docs share the same seam and files) | auto | merge rule; deviates from the "2" in the defaults block |
| Spec | Touch failure | log, never fail recall | auto | recall is read path |
| Spec | Touch monotonic | never moves `last_accessed` backwards | auto | out-of-order clocks |
| Spec | Classification | needs-human-review (public port change, ADR) | auto | |
