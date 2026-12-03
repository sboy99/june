# Cron semantics and job store (SHIP-345, P6.1)

Status: ready-for-agent
Source: Linear SHIP-345, milestone "Phase 6: Scheduling and interfaces"
Branch: `contactsagarbera/ship-345-p61-cron-semantics-and-job-store`

## Problem Statement

June has no way to do work on a schedule. `scheduling/ports.py` holds an empty `JobStore` stub. Before Jobs can run unattended (SHIP-346) there must be a precise, tested definition of when a Job is due, a durable store, and a Tick that is safe when two tickers overlap or the process was down.

## Solution

`june.scheduling` gains a pure Schedule parser (5-field cron and `@every`, UTC), an immutable `Job`, the `JobStore` port with SQLite and in-memory adapters, and an idempotent `tick(now)` that claims due Jobs with a compare-and-set. Nothing runs the claimed Jobs here. Decisions are recorded in [ADR 0017](../../docs/adr/0017-scheduling-semantics.md).

## User Stories

1. As an operator, I want standard 5-field cron (`*`, lists, ranges, `/step`) so that schedules look familiar.
2. As an operator, I want `@every 90m`-style schedules (units `s`, `m`, `h`, `d`, from 60 s to 366 days) so that I can express fixed intervals.
3. As an operator, I want day-of-month and day-of-week to combine with OR when both are restricted, so that cron behaves as it always has.
4. As an operator, I want a bad or impossible schedule (for example `0 0 31 2 *`, no occurrence in 5 years) rejected with `InvalidSchedule` when it is parsed, so that it never reaches the store.
5. As an operator, I want all schedules in UTC, so that DST cannot skip or double a run.
6. As an operator, I want `@every` to count from the previous scheduled time, so that run duration does not make it drift.
7. As an operator, I want `add` to compute the first `next_run_at` strictly after now, using the `Clock`.
8. As an operator, I want a name of at most 100 characters, a prompt of at most 4000, and at most 50 Jobs per user, with violations raising a `DomainError`, so that the store stays bounded.
9. As an operator, I want Job ids from the shared `IdGenerator`.
10. As an operator, I want `get`, `remove` and `set_enabled` scoped to the user, with another user's Job treated as not found.
11. As an operator, I want `list_for_user` so that a user's Jobs can be shown.
12. As an operator, I want `set_enabled(False)` to stop the Tick claiming the Job, and enabling it again to recompute `next_run_at` from now with no catch-up.
13. As an operator, I want a Tick to claim every enabled due Job once and return `ClaimedJob`s, so that SHIP-346 can run them.
14. As an operator, I want two Ticks over the same store (two processes, or overlapping) never to claim the same occurrence, via a compare-and-set on `next_run_at` in one transaction.
15. As an operator, I want a Job that missed several occurrences claimed once, with `next_run_at` moved to the first occurrence after now.
16. As an operator, I want a Job removed or changed between listing and claiming to be skipped, not to fail the Tick.
17. As an operator, I want a corrupt stored row skipped and logged (no secrets, no prompt text), and the other Jobs still claimed.
18. As an operator, I want SQLite busy errors surfaced as `TransientAdapterError` and other SQLite errors as `PermanentAdapterError`.
19. As an operator, I want `last_run_at` set at claim time.
20. As a developer, I want an in-memory `JobStore` that passes the same contract suite as SQLite.

## Implementation Decisions

- Placement: `scheduling/schedule.py` (parser, next occurrence; pure, no I/O), `scheduling/job.py` (`Job`, `ClaimedJob`, limits as named constants), `scheduling/ports.py` (`JobStore`), `scheduling/tick.py` (`tick`), `scheduling/adapters/sqlite.py` and `scheduling/adapters/in_memory.py`. Export through `scheduling/__init__.py`.
- Hand-written parser, no new dependency. Next occurrence is searched minute by minute for cron (bounded 5-year horizon, skipping by field for speed) and computed arithmetically for `@every`.
- `JobStore` claim operation takes the Job id and the expected `next_run_at`, and returns whether it won. `tick(store, clock)` lists due Jobs, claims each, and returns the winners as `ClaimedJob` (Job plus scheduled occurrence).
- SQLite adapter follows `conversation.adapters.sqlite`: one connection, a lock, work in a worker thread, file `data_dir / "jobs.db"`. `composition.py` builds it and exposes `App.job_store`.
- Errors: `InvalidSchedule(DomainError)`; corrupt rows `PermanentAdapterError("stored job is corrupt")`.
- Layering: `scheduling` stays in the top layer; adapters import `sqlite3` only inside `adapters/` (contracts 4 and 5 unchanged).
- Glossary entries (Schedule, Job, Job store, Tick, Claimed job), the `docs/ARCHITECTURE.md` line and ADR 0017 are already written.

## Testing Decisions

- Test external behaviour only: what a Schedule string accepts or rejects and the occurrences it yields, what the store returns, and what a Tick claims. Not SQL text or internal helper structure.
- **Schedule tests** (pure, table-driven): each field form, OR rule, month and leap-day edges, `@every` bounds, rejection cases, impossible cron, next occurrence strictly after a given time.
- **JobStore contract suite** run against both adapters: add and limits, user scoping, enable and disable, remove, claim compare-and-set (second claim of the same occurrence loses), corrupt row skipped by the Tick (SQLite only).
- **Tick tests** with `FixedClock`: nothing due, one due, coalesced catch-up after downtime, disabled Job, Job removed mid-Tick, two overlapping Ticks (a thread or task race on the SQLite adapter) claiming each occurrence once.
- Composition test: `build_app` exposes a working `job_store` under `data_dir`.
- Prior art: `tests/unit` session store tests and the memory contract suites. `make check` passes, `june.scheduling` at least 80% covered, import-linter contracts unchanged.

## Out of Scope

Running claimed Jobs, the poll loop, retries and run history (SHIP-346). Scheduling consolidation (SHIP-346). Any agent tool, CLI command or HTTP route for Jobs. A `kind` field. Per-job timezones.

## Further Notes

Linear: SHIP-345. Related: ADR 0017, ADR 0006 (one composition root), ADR 0011 (gates fail closed; relevant when Jobs become model-creatable), `docs/ARCHITECTURE.md`.
