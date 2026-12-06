# 03 Review 2 fixes

Status: closed
Spec: ../spec.md (see "Review 2")

1. `evals/retrieval/benchmark.py`: replace the bare 50 ms p95 budget by baseline (48.1 ms, named constant with a comment pointing at the spec) times 1.10; update the ADR 0028 consequences text and `make bench-recall` docs accordingly. Do not change anything else about what is measured.
2. Add a v3 -> v4 migration test: build a v3 database with the old broad update trigger, run `migrate`, assert `sqlite_master` shows `UPDATE OF content, tags` and `user_version` is 4.
3. Add an assertion that `touch` leaves the FTS content unchanged; use a 5 ms fraction in `test_touch_compares_times_with_and_without_fractions`.
Done when `make check` and `make arch` are green and one `make bench-recall` run is recorded in the spec.
