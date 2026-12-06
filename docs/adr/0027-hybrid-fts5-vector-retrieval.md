# ADR 0027: Hybrid FTS5 and vector retrieval in the SQLite index

- Status: accepted

## Context
Recall used cosine similarity only. A vector blurs exact names, ids, tool names and error strings, especially in a long natural-language query with one rare token. Paraphrases still need vectors. The index is SQLite (ADR 0026) and stays one file.

## Decision
Migration v3 (`PRAGMA user_version`) adds `content` and `tags` columns to `entries` (the Fact text or Episode summary; the memory type and profile key), fills them from `item_json`, and builds an external-content FTS5 table `entries_fts` (`porter unicode61 remove_diacritics 2`) with insert, update and delete triggers, then `rebuild`. Writes use `INSERT ... ON CONFLICT DO UPDATE` (not `INSERT OR REPLACE`), so the update trigger fires and the rowid is stable.

Vectors live in `sqlite-vec` `vec0` tables, one per embedder dimension (`vec_entries_<n>`, cosine, partition key `user_id`, metadata `kind_code` and `active`), sharing the rowid of the `entries` row. The record, its FTS row and its vector are written and deleted in one transaction. `vector_json` stays the source of truth: on open the `vec0` tables are rebuilt from it where rows are missing. If `sqlite-vec` cannot load, a warning is logged and search is an exact Python cosine scan. Missing FTS5 is a hard startup error. WAL mode and `busy_timeout` are set at startup (a refused WAL is a warning). Searches that `vec0` cannot answer exactly (an episode status filter, a zero vector, rows of another embedder with the same dimension, and, for a user with at most 5000 entries, a tie at the cut) use the scan. Beyond 5000 entries a tie at the cut of the vector list may keep a different tied entry than id order would.

`VectorIndex.hybrid_search` takes the top 50 of the keyword list and the top 50 of the vector list, both scoped to the user with superseded Facts excluded, and merges them by Reciprocal Rank Fusion (k=60). A hit carries the RRF score, the cosine similarity, a `snippet()` and its rank in each list. Query text is cleaned: every word is quoted, filler words (a small English list) are dropped, so no operator in the text can change the query. The keyword list first uses entries holding every word (AND, BM25) and, when there are none, entries holding any word (OR). A query with no word left gives the vector list only. `Recall` calls `hybrid_search` and multiplies the RRF score by recency; R1.2 replaces that scoring. A keyword match is kept whatever its cosine similarity; `min_similarity` filters only entries found by vectors alone. `optimize()` merges FTS5 segments for the R1.12 lifecycle job.

Skills get an FTS5 table `skills` (name, description) in the same database, behind the `SkillIndex` port (`SqliteSkillIndex`). `FileSkillStore` keeps it in step on save and delete and serves `SkillStore.search`, which returns Skill names. The Skill files stay the source of truth: the index is rebuilt from them on the first search after start and after any index failure (the file write is never undone). The table is created with `IF NOT EXISTS`, outside the `entries` migration versions. Like the vector index and the session store, the `SqliteSkillIndex` connection that `build_agent` creates lives for the whole process: the agent has no store teardown hook (`stop_mcp_servers` closes only MCP transports), so the OS closes it at exit. Tests close their own instances.

## Consequences
Hybrid search beats vector-only on the exact-match subset of the recall eval (`make eval-retrieval`; numbers in the PR). The eval is synthetic and uses the hashing embedder, so its absolute numbers say little about a real model; the gain is from keyword exactness. Recall latency at 100k records is checked by the opt-in `make bench-recall` (p95 under 50 ms; ADR 0028 replaces this absolute budget by baseline +10%).

Known gaps: porter stems English only, so Hindi and mixed-language text match exact words only (no trigram or other tokenizer yet). RRF uses ranks, not scores, so a strong sole keyword match can be outranked by entries that appear in both lists. Entries with another embedder identity can still come back through the keyword list. A database written by this code is refused by older code.

## Alternatives considered
A separate vector store (a second file or service; breaks the one-transaction write); a trigram table (larger index, not needed for the listed cases); learned fusion or an LLM re-ranker (out of scope); `INSERT OR REPLACE` with recursive triggers (hidden cost, rowid churn).
