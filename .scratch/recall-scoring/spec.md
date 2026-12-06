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

## Baseline
`make bench-recall` on unchanged code (branch off `main`, 100k records, 200 queries, hashing embedder, no `touch`): median 33.2 ms, p95 48.1 ms (budget 50.0 ms).

## After the change
`make bench-recall` with `touch` on every recall (same setup): median 35.0-35.3 ms, p95 47.0, 47.2, 48.7 ms in three runs and one run just over the 50 ms script budget (measured alongside baseline reruns of p95 45.5-53.6 ms, so run-to-run noise is about 5 ms). Limit is baseline +10% = 52.9 ms; met. A first version (FTS update trigger firing on every update) measured p95 51-57 ms: every touch added an FTS5 delete and insert segment that slowed later keyword searches. Fixed by migration v4 (trigger `AFTER UPDATE OF content, tags`); see ADR 0028.

Review 1 re-measure (after the upsert `max` fix; the benchmark now also asserts that recalled records moved `last_accessed`, and passed): three runs, median 35.0-35.2 ms, p95 50.8, 48.3, 51.4 ms. Median p95 50.8 ms, within the 52.9 ms limit (baseline +10%). Two of three runs were over the 50 ms script budget (50.8 and 51.4 ms); the script budget is unchanged and is not the acceptance criterion.

Review 2 re-measure (script budget now baseline 48.1 ms x 1.10 = 52.9 ms): one run, median 35.0 ms, p95 52.7 ms, PASS (close to the limit; run-to-run noise is about 5 ms).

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
| Build | Benchmark criterion | script budget (50 ms) unchanged; acceptance is p95 within baseline +10% (52.9 ms) | auto | spec acceptance |
| Build | Touch regression fix | migration v4 narrows FTS update trigger to `content, tags`; ADR 0028 records it (extends ADR 0026, no contradiction) | auto | touch with the old trigger put p95 over +10% |
| Build | `touch` storage | update `item_json` via `json_set`; no mirror column exists; compare with `julianday`, batches of 500 ids | auto | fractional-second ordering, SQLite variable limit |
| Build | Settings | `JUNE_RECALL_HALF_LIFE_DAYS` float > 0; weights float >= 0, all-zero rejected at load | auto | spec scope |
| Build | Naive `at` in `touch` | raises `PermanentAdapterError` | auto | stored times are UTC |
| Build | `RecalledMemory.importance` default | 0.5 (`DEFAULT_IMPORTANCE`), last field | auto | keeps existing constructors valid |
| Build | Retrieval eval runner | passes `active_only=True` to `hybrid_search` | auto | preserves its old results now that the adapter honours the filter |
| Build | Touch error handling | only `AdapterError` is swallowed and logged | auto | port contract; programming errors still surface |

## Review 1
Found: one blocker, five should-fix-class items. Blocker: (1) `evals/retrieval/benchmark.py:3` docstring is 103 chars, E501 fails `make check`. Should-fix: (2) touch-failure log keeps only the exception type name; (3) `hybrid_search` docstring in `ports.py` is rewrapped mid-sentence; (6) the benchmark never asserts that `touch` wrote anything, and the +10% margin is inside run-to-run noise; (7) the upsert overwrites `last_accessed` with the caller's in-memory value, so a stale Remember/Consolidate re-upsert moves it backwards. Nits (left): repeated `weights.normalised()`; second `type: ignore` in the eval runner; `julianday` millisecond resolution; `RecalledMemory.importance` default. Checked and correct: score normalisation, superseded exclusion in every path, `touch` scoping, migration v4, docs.
Decided: fix 1, 2, 3, 6, 7 in ticket 02. For 7, the upsert keeps the larger `last_accessed` (auto: keeps the glossary invariant, one SQL change). For 6, add a post-run assertion that touched records moved `last_accessed`, and record the median of several runs. Add a small test that a content or tag change after migration v4 still updates FTS (cheap, covers the one gap the reviewer saw).
| Review 1 | Lint failure | blocker, fix | auto | `make check` is acceptance |
| Review 1 | Upsert vs `last_accessed` | keep the larger value in the upsert | auto | invariant holds in every write path |
| Review 1 | Bench evidence | assert touch wrote; report median of several runs | auto | margin is inside noise |
| Review 1 | Nits | left | auto | no ticket for nits |
| Review 1 | Fix: touch log | `exc_info=exc`, message has no user data | auto | keeps traceback, no content logged |
| Review 1 | Fix: upsert SQL | `item_json = json_set(excluded.item_json, '$.last_accessed', larger of stored and incoming)` compared with `julianday` | auto | same ordering rule as `touch` |
| Review 1 | Fix: bench assertion | after the run, every recalled id must have `last_accessed` later than its creation; empty recall fails | auto | proves touch ran in the timed path |
| Review 1 | Fix: bench evidence | median p95 of 3 runs = 50.8 ms (limit 52.9); two runs over the 50 ms script budget recorded | auto | spec acceptance |

## Review 2
Found: no blockers; all Review 1 items resolved (new contract tests run on all three adapters). Should-fix: (1) `evals/retrieval/benchmark.py` still has `P95_BUDGET_MS = 50.0`, so `make bench-recall` exits 1 on runs the spec calls passing (50.8, 51.4 ms); the script contradicts the acceptance limit (baseline +10% = 52.9 ms); (2) no v3 -> v4 migration test: nothing checks that a v3 database loses the broad FTS trigger and keeps the narrowed one. Nits (left except the cheap `touch`-leaves-FTS-alone assertion): `julianday` ms resolution and a fragile 500 us test; no `at >= created_at` check in `touch`; repeated `weights.normalised()`; second `type: ignore`.
Decided: fix 1 and 2 in ticket 03. For 1, the script derives its budget from the recorded baseline p95 (48.1 ms) times 1.10 instead of a bare 52.9, and the ADR notes that the older 50 ms absolute budget of ADR 0027 is replaced by this relative one for R1.2 (auto: matches the issue's wording; flagged for the human reviewer because it relaxes a script check). Use a 5 ms fraction in the fragile test.
| Review 2 | Script latency budget | baseline p95 x 1.10, constants in the script, ADR 0028 notes it | auto | acceptance is relative to baseline; flag in PR |
| Review 2 | Migration test | add v3 -> v4 test | auto | only guard is a bench run |
| Review 2 | Nits | left, except 5 ms fraction and touch-leaves-FTS assertion | auto | cheap |
| Review 2 fixes | Fraction test + FTS check | 5 ms fraction; touch-leaves-FTS asserted via keyword search after touch | auto | cheap, per ticket |
| Review 2 fixes | Docs for new budget | ADR 0027 and 0028 and Makefile comment updated | auto | keep docs matching the script |

## Review 3
Found: no blockers; all Review 1 and 2 items resolved. Should-fix, left unresolved because the loop stops after 3 rounds: (1) ADR 0028 and this spec do not say plainly that the +10% latency gate is inside run-to-run noise (p95 runs 47.0, 47.2, 48.7, 50.8, 48.3, 51.4, 52.7 ms against a 52.9 ms limit; baseline reruns spanned 45.5 to 53.6 ms), so a correct build can fail `make bench-recall` at random; a single failing run should be re-run, and the evidence is the median of several runs (about 51 ms); (2) `hybrid_search` called without a filter now returns superseded Facts (spec-mandated); `Recall` and the eval runner always pass `active_only`, so nothing leaks today, but the port docstring does not warn and no test pins the no-filter behaviour. Nits: `BASELINE_P95_MS` is a one-machine constant; the v3 -> v4 test starts from a fresh v4 database, not a real v2 path.
Decided: do not fix in this PR; flag for the human reviewer. Classification: needs-human-review (public port change, migration v4, ADR, relaxed benchmark script check, unresolved findings).
| Review 3 | Remaining should-fix 1 and 2 | unresolved, flagged in PR | auto | loop limit reached |
| Review 3 | Classification | needs-human-review | auto | public port, migration, ADR, relaxed script check, unresolved findings |

## Review 3 follow-up
User asked for the two open should-fix items to be fixed after the loop stopped. Done: ADR 0028 now says the latency gate is statistical (noise about 5 ms, median about 51 ms, re-run a single failure, baseline is one machine); the `hybrid_search` port docstring warns that no filter includes superseded Facts, and a contract test pins it. `make check` (2039 passed) and `make arch` green.
| Review 3 follow-up | Remaining should-fix 1 and 2 | fixed on user request, PR marked ready | user | |
