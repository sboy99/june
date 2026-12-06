# 03: Review 1 fixes

Status: ready-for-agent
Blocked by: none

Fix both should-fix findings from Review 1 in `.scratch/affect-relationship-store/spec.md` (SHIP-518):

1. `SqliteAffectStore._in_transaction`: guard `COMMIT` in the same try block, roll back on failure with `contextlib.suppress(sqlite3.Error)` so a failed `ROLLBACK` never masks the original error, and keep the connection usable afterwards. Consider `PRAGMA journal_mode=WAL` only if it is safe for the adapter's other tests. Add a test where `COMMIT` fails and a later `record` succeeds.
2. Time ordering: read `now` after the write lock is held in `SqliteAffectStore.record`, and make `apply_event` use `max(now, mood.at)` for the new mood time so `mood.at` never moves backwards. Add a domain test and a store test for out-of-order timestamps.

Done when: both have tests that fail without the fix, existing assertions unchanged, `make check` and `make arch` pass.
