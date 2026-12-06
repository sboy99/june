# 05 Bring recall p95 under 50 ms at 100k records

Status: closed
Spec: ../spec.md (Review 2 follow-up)

`make bench-recall` reports p95 75.1 ms (median 44.4 ms). Profile, find the cause (compare against commit aa523f0 and fb8ab29; check per-call `sqlite_master` lookups in `sqlite_vec.py`, FTS query, vec0 knn, snippet, row fetch), and fix it. Options: cache the table-name set but invalidate on rollback/failure (keep the Review 1 retry test passing), avoid repeat queries, fetch rows in one statement. Do not loosen the 50 ms budget or shrink the dataset. Run the benchmark 3 times and report median and p95 for each.
Done when p95 < 50 ms on a clean run, `make check` and `make arch` pass; commit `fix: ...`; close the ticket. If it cannot be met, report the profile and best number plainly.

## Resolution

Profile at 100k records (warm): vec0 knn 28-31 ms (brute-force floor), FTS 3-5 ms, row fetch 2 x ~5 ms (planner scanned the `user_id` index instead of the rowid lookup), `sqlite_master` lookup 0.0 ms (not a cause; no cache added, so the Review 1 rollback retry test is untouched). Tail cause: snippet() ran for every FTS match before LIMIT, and the 2 MiB page cache was evicted by each vector scan, so FTS pages were cold for the first ~20 queries.
Fixes: one rowid-IN row fetch with `+user_id`; FTS ranks and limits in a subquery before `snippet`; `cache_size` 256 MiB cap; benchmark runs `optimize()` after load.
Bench (median / p95 ms): 34.8/48.5, 34.8/46.9, 35.0/48.7. Before: 44.3/74.7.
