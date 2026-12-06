# 03 Review 1 fixes

Status: ready-for-agent
Spec: ../spec.md (Review 1)

1. `sqlite_vec.py` `_ensure_table`/`write`: add a dimension to the cache only after commit (or re-check `sqlite_master`); test write failure then retry at the same new dimension.
2. `file_skill_store.py` `search`/`save`/`delete`: serialise rebuild with an `asyncio.Lock`; test a save during the first search is not lost.
3. `recall.py` / `sqlite_index._keyword_rows`: mark hits from the OR fallback; only AND-matched keyword hits bypass `min_similarity`. Test both.
4. `SqliteSkillIndex.close()`; `FileSkillStore` closes an index it created itself.
Done when `make check` and `make arch` pass; commit `fix: ...`; close the ticket.
