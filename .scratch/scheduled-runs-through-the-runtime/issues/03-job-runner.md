# JobRunner

Status: resolved
Blocked by: 01, 02

Spec: ../spec.md (stories 1-5, 7, 8, 10, 11, 13, 17; decisions: JobRunner, Concurrency, Recorded outcomes, Log lines; Testing Decisions: Runner tests, Retention, Recovery and shutdown). ADR 0018.

Implement `scheduling/runner.py` `JobRunner` with narrow Protocols (chat port, consolidation port, session deleter, JobStore, RunStore, Clock, IdGenerator). `run_once(now)` does one Tick, runs each Claimed job (Semaphore-limited, per-run timeout), records JobRuns, prunes and deletes pruned Sessions, plus a polling `run` loop with shutdown grace and interrupted recording, and startup recovery of leftover running rows. Test through `run_once` with FixedClock and fakes/mock model; no sleeping.

Done when: all listed runner, retention, recovery and shutdown tests pass; `june.scheduling` >= 80% covered; `make check` passes.

## Answer

Implemented on integration/ship-346.
