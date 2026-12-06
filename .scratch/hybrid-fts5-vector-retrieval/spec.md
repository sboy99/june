# Hybrid FTS5 + vector retrieval

Source: Linear SHIP-530 (R1.2a). Branch: `factory/SHIP-530-hybrid-fts5-vector-retrieval`. Blocked by SHIP-515 (merged). Blocks SHIP-516 (R1.2).

## Goal
Recall finds exact names, IDs, tool names and error strings (keyword, SQLite FTS5 BM25) and still finds paraphrases (vectors), merged into one relevance score that R1.2 builds on.

## Scope
- Migration v3 (`PRAGMA user_version`): add `content` and `tags` columns to `entries`, fill from existing items; external-content FTS5 table over them (`porter unicode61 remove_diacritics 2`); insert/update/delete triggers; `rebuild` once.
- Vectors in a `sqlite-vec` `vec0` table in the same file, one table per embedder dimension. Record, FTS row and vector are written and deleted in one transaction. `vector_json` stays the source of truth for rebuilds. If `sqlite-vec` cannot load: log a warning and fall back to the Python cosine scan. Missing FTS5 is a hard startup error.
- `VectorIndex.hybrid_search(user_id, query_text, vector, limit, filter, embedder)`: top 50 FTS (user-scoped, superseded excluded) + top 50 vector, merged by Reciprocal Rank Fusion (k=60). Hits carry the RRF score, a `snippet()` and per-list ranks. Existing `search` stays.
- Query cleaning: every word quoted before `MATCH`; `"`, `-`, `NOT`, `NEAR`, `*` cannot change the query. Blank-after-cleaning query: vector side only.
- `Recall` uses `hybrid_search`, still multiplies by recency (R1.2 replaces scoring).
- Skill FTS: a `skills` FTS5 table in the same database (trigger + description), synced by the skill store on save/delete; skill search returns names. Files remain the source of truth.
- Startup checks: `ENABLE_FTS5`, extension loading, WAL mode, `busy_timeout`.
- `optimize()` on the index for the R1.12 lifecycle job (job not built here).
- Eval: labelled recall set (50-100 queries: exact-name, ID, paraphrase) under `evals/`, comparing hybrid vs vector-only (recall@5, MRR), hashing embedder, deterministic. Opt-in latency benchmark at 100k records (p95 < 50 ms), not in `make check`.
- Docs: glossary entries, ARCHITECTURE status note, ADR 0027.

## Non-goals
Trigram table; Hindi/mixed-language tokenizers (known gap: porter stems English only); learned fusion or LLM re-ranker; leaving SQLite; `memory search` CLI (R1.13); lifecycle job (R1.12).

## Acceptance
- Hybrid recall@5 and MRR >= vector-only overall; clearly better on exact-name and ID subset; numbers in the PR.
- Contract test: insert, update, forget keep FTS and vector in sync; forgotten record never returns.
- Hostile query strings never raise and never change filtering.
- Cross-user leak test passes; results always filtered by `user_id`.
- p95 recall < 50 ms at 100k records (benchmark).
- `make check` and `make arch` pass.

## Decisions
| Phase | Question | Answer | By | Why |
|---|---|---|---|---|
| Grill | FTS text source | Add real `content`/`tags` columns to `entries` | user | keeps trigger design |
| Grill | Vectors | Move to sqlite-vec vec0 with fallback | user | latency + one transaction |
| Grill | Port shape | New `VectorIndex.hybrid_search` | user | one place for fusion |
| Grill | Skill FTS | SQLite skill index table synced by skill store | user | meets issue bullet |
| Grill | Defaults block | Approved as shown | user | |
| Spec | Tickets | 2: index, then skills | auto | skills touch a separate store and seam |
| Spec | vec0 tables | one per dimension | auto | vec0 fixed dimension |
| Spec | sqlite-vec missing | warn + Python cosine fallback | auto | keeps app usable |
| Spec | Eval data | synthetic, hashing embedder | auto | deterministic, no network |
| Spec | Benchmark | opt-in, not in make check | auto | slow |
| Spec | Classification | needs-human-review (data model, migration, dependency, ADR) | auto | |
| Build | Keyword list AND or OR | AND first, OR if no match | auto | exact tokens win, natural queries still match |
| Build | Filler words in keyword query | drop small English stopword list | auto | rare id must not lose to common words |
| Build | `min_similarity` with RRF | applies only to vector-only hits; keyword hits always pass | auto | chat's 0.1 floor would drop exact-id hits |
| Build | `RecalledMemory.similarity`/`score` | cosine / RRF x recency | auto | R1.2 replaces scoring |
| Build | `hybrid_search` and `active_only=False` | superseded always excluded | auto | spec |
| Build | Other-embedder entries in keyword list | included | auto | keyword needs no vector |
| Build | `tags` content | memory type + profile key | auto | spec undefined |
| Build | vec0 ties / large users | exact scan up to 5000 entries per user; above, ties at cut may differ | auto | full scan 3 s at 100k |
| Build | vec0 filters | user_id partition + kind + active; episode-status falls back to scan | auto | vec0 can't express OR |
| Build | Skill index failure | warn, keep file, rebuild on next search | auto | files are source of truth |
| Build | `skills` table in migration v3 | no, `IF NOT EXISTS` | auto | independent of entries versions |
| Build | Eval in `make check` | yes (offline, fast); `make eval-retrieval`, `make bench-recall` added | auto | guards acceptance |

Eval (80 queries, hashing embedder, synthetic): overall recall@5/MRR vector 0.713/0.650 -> hybrid 0.950/0.943; exact+id subset 0.680/0.620 -> 1.000/1.000; id only 0.600/0.401 -> 1.000/1.000; paraphrase 0.767/0.700 -> 0.867/0.849. Latency at 100k: median 43.9 ms, p95 48.1 ms.

## Review 1
Found: no blockers. Should-fix: (1) vec0 dimension cache survives a rolled-back first write at a new dimension, so later writes fail until restart; (2) skill index rebuild in `search` races with save/delete and can drop a skill; (3) keyword hits from the OR fallback bypass `min_similarity`, so one common word injects irrelevant memories; (4) default in-memory `SqliteSkillIndex` is never closed. Nits: malformed `item_json` in migration not translated to `PermanentAdapterError`; migration recomputes all rows if rerun; `0.0 if None` distance; slow scan when embedder differs; O(n^2) `.index`; skill `limit` check; `SqliteVectorIndex` ~470 lines.
Decided: fix all four should-fix in ticket 03. (3): only AND-matched keyword hits bypass the floor; OR-fallback hits must also clear `min_similarity` (auto: keeps exact-id behaviour, blocks one-word noise). (4): add `close()` to the skill index and have `FileSkillStore` close an index it created. Nits left as is, except none.
Changed: see ticket 03.
| Review 1 | Floor for OR-fallback hits | apply `min_similarity` | auto | block one-word noise |
| Review 1 | Nits | left | auto | no ticket for nits |
| Review 1 fix | vec0 cache bug | drop the cache, read `sqlite_master` each time | auto | cannot go stale |
| Review 1 fix | OR-fallback flag | `HybridHit.fts_strict` (default False) | auto | backward compatible |
| Review 1 fix | `close()` on `SkillIndex` port | no; only `FileSkillStore.close()` for an owned index | auto | port is a Protocol |

## Review 2
Found: no blockers; all four Review 1 items resolved. Should-fix: (S1) no `Recall`-level test pins the `fts_strict` bypass of `min_similarity`; (S2) production skill index (passed in by `agent.py`) is never closed. Nits: eager fallback-similarity default in `_hybrid`; O(n^2) `.index()`; `0.0 if None` distance; `asyncio.Lock` created in `__init__`; `replace_all` failure in `search` propagates.
Decided: fix S1 and S2 in ticket 04. Re-run `make bench-recall` after the vec0 cache removal and record the numbers. Fix the eager-default nit while there (one line). Other nits left.
| Review 2 | S2 close in prod | close in agent teardown if a hook exists, else document process lifetime in ADR 0027 | auto | avoids widening the port |
| Review 2 | Benchmark | re-run before PR | auto | thin p95 margin |
| Review 2 fix | Skill index close in prod | documented process lifetime in ADR 0027 | auto | no teardown hook exists |
| Review 2 fix | Bench p95 | 75.1 ms (median 44.4) after ticket 04; 72.8 ms before it; build run measured 48.1 ms. Fails the 50 ms criterion; open ticket 05 | auto | acceptance criterion, regression likely from Review 1 cache removal |

## Review 2 follow-up
Ticket 04 closed. `make bench-recall` at 100k records fails the p95 < 50 ms acceptance criterion (75.1 ms). The pre-fix build run reported 48.1 ms, so ticket 05 must find the cause (suspect: per-call `sqlite_master` lookups after the Review 1 cache removal, or run-to-run noise) and bring p95 under budget without weakening the criterion.
| Latency fix | Table-name cache | none | auto | sqlite_master lookups cost 0 ms; cache risks rollback bug |
| Latency fix | Benchmark calls `optimize()` after load | yes | auto | production maintenance API; cold FTS pages otherwise |
| Latency fix | `PRAGMA cache_size` | 256 MiB cap (not preallocated) | auto | 64 MiB left cold tail |
| Latency fix | Row fetch + snippet | one `rowid IN` statement; rank/limit in subquery before `snippet()` | auto | cut tail latency |
| Latency fix | Reduce vec0 brute-force | no | auto | budget met; floor 28-31 ms |

Latency after ticket 05 (100k records, 3 runs): median ~35 ms; p95 48.5 / 46.9 / 48.7 ms. Passes, thin margin (vec0 brute force is the floor).

## Review 3
Found: no blockers. One should-fix, left unresolved because the loop stops after 3 rounds: the 100k p95 < 50 ms result (p95 45.2-48.7 ms over 4 runs) holds only after `optimize()` is called post-load, and nothing in `src/` calls it yet (the R1.12 lifecycle job is out of scope). A real database with many incremental upserts may be slower until that job exists. Nits (left): no direct unit test of `_fetch_by_rowid` with a foreign rowid (leak is covered indirectly, no leak found); unqualified `kind`/`superseded_by`/`status` in the FTS inner join; 256 MiB `cache_size` is a per-connection cap, not preallocated; thin benchmark margin.
Decided: do not fix in this PR. Flag for the human reviewer: either call `optimize()` on startup/after bulk writes or accept until R1.12.
| Review 3 | `optimize()` gap | unresolved, flagged in PR | auto | loop limit reached; needs human call |
| Review 3 | Classification | needs-human-review | auto | data model, migration, new dependency, ADR, >400 lines, unresolved finding |
