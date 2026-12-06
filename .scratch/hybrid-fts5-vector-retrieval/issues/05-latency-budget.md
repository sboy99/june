# 05 Bring recall p95 under 50 ms at 100k records

Status: ready-for-agent
Spec: ../spec.md (Review 2 follow-up)

`make bench-recall` reports p95 75.1 ms (median 44.4 ms). Profile, find the cause (compare against commit aa523f0 and fb8ab29; check per-call `sqlite_master` lookups in `sqlite_vec.py`, FTS query, vec0 knn, snippet, row fetch), and fix it. Options: cache the table-name set but invalidate on rollback/failure (keep the Review 1 retry test passing), avoid repeat queries, fetch rows in one statement. Do not loosen the 50 ms budget or shrink the dataset. Run the benchmark 3 times and report median and p95 for each.
Done when p95 < 50 ms on a clean run, `make check` and `make arch` pass; commit `fix: ...`; close the ticket. If it cannot be met, report the profile and best number plainly.
