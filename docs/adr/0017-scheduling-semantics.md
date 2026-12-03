# ADR 0017: Scheduling semantics: UTC, hand-written parser, coalesced catch-up, at-most-once claim

- Status: accepted

## Context
June needs jobs that run unattended. The schedule dialect, the timezone rule, what happens after downtime and what happens when two tickers race are hard to change once jobs are stored, and each has an obvious but costly alternative.

## Decision
- **Dialect**: standard 5-field cron plus `@every <n><s|m|h|d>`. No seconds, macros or names. When day-of-month and day-of-week are both restricted they combine with OR (Vixie rule). `@every` runs from 60 s to 366 days and counts from the previous scheduled time, so it does not drift. A cron with no occurrence within 5 years is rejected when parsed.
- **Parser**: hand-written and pure, in `scheduling`; no cron library.
- **Time**: every Schedule is evaluated in UTC. No per-job timezone, so DST gaps and overlaps cannot occur.
- **Catch-up**: after downtime a Tick claims a Job once, for its earliest missed occurrence (the stored `next_run_at` the claim is keyed on), and moves its next run time to the first occurrence after now.
- **Claim**: a Tick claims each due Job in one SQLite transaction by advancing `next_run_at` with a compare-and-set on the old value, so two tickers never claim the same occurrence. Delivery is at-most-once: a crash after the claim loses that run. There are no leases, retries or run history.
- **Boundaries**: `tick(now)` is a plain function over the `JobStore` port and the `Clock`; it has no timer. Running claimed Jobs is a later ticket. No tool, CLI command or HTTP route creates Jobs yet, because a model-creatable Job is a self-prompting persistence vector that needs its own Risk and Gate decision.
- **Errors**: invalid input raises a `DomainError` subclass (`InvalidSchedule`). A corrupt stored row raises `PermanentAdapterError`; the Tick skips and logs it and still claims the other Jobs.

## Consequences
Easy to test and reason about, with no dependency and no clock-dependent DST bugs. Users who think in local time must convert to UTC. A run can be lost to a crash between claim and run. Adding retries later needs a lease or run table and a new ADR.

## Alternatives considered
- A cron library (croniter): more features, but a dependency and a dialect we do not control; our dialect is small.
- Per-job IANA timezone: friendlier, but DST edge cases for little current value; can be added later.
- Catch up every missed occurrence: floods the agent after downtime.
- At-least-once with leases and retries: avoids lost runs but can run a job twice, and a duplicated agent action (a message sent twice) is worse than a skipped one.

## Layering exception

`composition` builds the job store, which gives `interfaces` an indirect path to `scheduling` through the composition root. Contract 1 ignores `june.composition -> june.scheduling` (and its sqlite adapter) for that reason. Added in SHIP-345.
