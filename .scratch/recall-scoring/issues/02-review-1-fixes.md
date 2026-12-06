# 02 Review 1 fixes

Status: closed
Spec: ../spec.md (see "Review 1")

1. Wrap the 103-char docstring at `evals/retrieval/benchmark.py:3`; `make check` must pass lint.
2. `Recall` touch-failure log: log the exception detail (`exc_info=True` or `exc`), no user data.
3. Re-flow the `hybrid_search` docstring paragraph in `src/june/memory/ports.py`.
4. Benchmark: after the run, assert touched records have a moved `last_accessed`; run it several times and record the median p95 in the spec "After the change" section, including any run over the 50 ms script budget.
5. SQLite upsert keeps the larger `last_accessed` (`max` of stored and incoming); add a contract test (stale re-upsert after touch does not move it back).
6. Test: after migration v4, a content or tag change still updates the FTS row.
Done when `make check` and `make arch` are green and the spec numbers are updated.
