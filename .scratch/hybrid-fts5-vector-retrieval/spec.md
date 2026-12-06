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
