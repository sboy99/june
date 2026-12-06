# 04 Review 2 fixes

Status: ready-for-agent
Spec: ../spec.md (Review 2)

1. Add a `Recall` test with a fake index: a low-similarity `fts_strict=True` hit is kept, a low-similarity `fts_strict=False` hit is dropped.
2. Close the production skill index at agent teardown if a hook exists; otherwise document process-lifetime in ADR 0027.
3. `sqlite_index._hybrid`: compute the fallback similarity only for keyword-only hits.
4. Re-run `make bench-recall` and report median and p95.
Done when `make check` and `make arch` pass; commit `fix: ...`; close the ticket.
