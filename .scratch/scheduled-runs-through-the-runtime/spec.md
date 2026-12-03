# Scheduled runs through the runtime (SHIP-346, P6.2)

Status: ready-for-agent
Source: Linear SHIP-346, milestone "Phase 6: Scheduling and interfaces"
Branch: `contactsagarbera/ship-346-p62-scheduled-runs-through-the`
Depends on: SHIP-345 (Schedule, `Job`, `JobStore`, `tick`), spec in `.scratch/cron-semantics-and-job-store/spec.md`. It is not implemented yet on this branch; it must land first, or be built first in this branch. This ticket adds `kind` to `Job` (SHIP-345 listed it as out of scope).

## Problem Statement

A Tick claims due Jobs but nothing runs them. June cannot yet do unattended work, and Consolidation only runs after every third ended Session.

## Solution

`june.scheduling` gains a `JobRunner` that polls, runs a Tick and runs each Claimed job. A `prompt` Job becomes a request through the existing `ChatService` with its own Session and a dedicated Budget. A `consolidate` Job runs Consolidation for its user. Each run is recorded as a `JobRun` and logged. An operator-only CLI creates and manages Jobs, and `june scheduler` runs the loop. Decisions are in [ADR 0018](../../docs/adr/0018-scheduled-runs-through-the-runtime.md); terms are in `docs/GLOSSARY.md` (Job kind, Scheduled run, Job run, Run store, Job runner).

## User Stories

1. As an operator, I want a due `prompt` Job sent as a request through the Chat service with a new Session for its user, so that every Gate applies as in a chat.
2. As an operator, I want each scheduled run under its own Budget (default 10 steps, 50000 tokens, 120 s) and a hard timeout above it, so that an unattended run cannot run away or hang the runner.
3. As an operator, I want scheduled runs to store no Episode and not count toward Consolidation, so that a frequent Job cannot flood memory.
4. As an operator, I want high-risk tool calls denied in scheduled runs (no Approver), with no change to the Gates.
5. As an operator, I want a `consolidate` Job (per user, empty prompt) to run Consolidation, so that Consolidation is scheduled the same way as any Job.
6. As an operator, I want a `prompt` Job to need a non-blank prompt and a `consolidate` Job an empty one, with violations raising a `DomainError` when the Job is added.
7. As an operator, I want a `JobRun` written as `running` when a run starts and updated at its end with the outcome (a Loop stop, `consolidated`, `failed` or `interrupted`), error code, Session id or Consolidation counts, so that I can see what happened.
8. As an operator, I want no reply text in the `JobRun` (the reply stays in the Session), and no prompt or reply text in logs.
9. As an operator, I want the last 50 `JobRun`s per Job kept, and pruning one to delete its Session, so that storage stays bounded.
10. As an operator, I want a failed run (non-`answered` stop, expected `AgentError` or unexpected exception) recorded and logged without retry or auto-disable, and without stopping other runs or the runner.
11. As an operator, I want at most 3 runs at once (`JUNE_SCHEDULER_MAX_CONCURRENT`), so that one slow Job does not delay the others.
12. As an operator, I want a poll interval setting (`JUNE_SCHEDULER_POLL_SECONDS`, default 30) and a shutdown grace setting (`JUNE_SCHEDULER_SHUTDOWN_GRACE_SECONDS`, default 30), plus settings for the scheduled-run Budget.
13. As an operator, I want shutdown (Ctrl-C or SIGTERM) to stop polling, wait for the grace period, then cancel what is left and record it `interrupted`; Claimed jobs not yet started never run.
14. As an operator, I want leftover `running` rows from a crash marked `interrupted` when `june scheduler` starts.
15. As an operator, I want `june scheduler` to boot the app, start the MCP servers, run the loop until stopped and then stop the servers; plain `june` is unchanged.
16. As an operator, I want `june jobs add --user U --name N --schedule S (--prompt P | --consolidate)`, `list --user U`, `remove`, `enable` and `disable`, so that I can manage Jobs. They are operator-only: no agent tool and no HTTP route.
17. As a developer, I want `JobRunner.run_once(now)` to do one Tick and its runs and return the `JobRun`s, so that tests never sleep.
18. As a developer, I want in-memory and SQLite `RunStore` adapters that pass the same contract suite.

## Implementation Decisions

- Placement (all in `june.scheduling`, top layer, may import `runtime`): `job.py` gains `JobKind` and the prompt/kind validation; `run.py` (`JobRun`, outcome names, retention constant); `ports.py` gains `RunStore` (save, update, list recent for a Job, mark leftover running as interrupted, prune and report pruned Session ids); `runner.py` (`JobRunner`); `adapters/sqlite_runs.py` and `adapters/in_memory_runs.py` (table in `jobs.db`). SQLite `jobs` gets a `kind` column.
- `JobRunner` depends on narrow Protocols: a chat port (`start_session`, `chat`), a consolidation port (matches `Consolidate`), a session deleter, `JobStore`, `RunStore`, `Clock`, `IdGenerator`. No import of `memory` internals; composition fills them.
- Scheduled Budget: the chat port given to the runner is `chat_service.with_agent_loop(...)` built with a `Budget` from settings, in `composition.py`. `build_agent_loop` is reused with a different Budget.
- A run does not call `end_session`; the Session was saved by `chat`.
- Concurrency: an `asyncio.Semaphore`. Per-run `asyncio.timeout` of the time budget plus a small margin (named constant).
- Recorded outcomes: `ChatReply.stop` for `prompt` runs (including `safety_denied`), `consolidated` for `consolidate` with counts from `ConsolidationResult`, `failed` with the error code, `interrupted`.
- Log lines use explicit fields `job_id`, `kind`, `occurrence`, `session_id`, outcome, duration; no Request context change, no prompt or reply text.
- CLI: `june scheduler` and `june jobs ...` in `interfaces/cli.py` (split into modules if it nears the file limit). `scheduler` reuses `start_mcp_servers` and `stop_mcp_servers`.
- `App` exposes `job_store`, `run_store` and `job_runner` (ADR 0006: one composition root).
- Layering contracts unchanged; `sqlite3` only inside `scheduling/adapters`.
- Docs: glossary entries and ADR 0018 are already written; update the `scheduling` line in `docs/ARCHITECTURE.md` and add the `kind` field to the Job glossary entry.

## Testing Decisions

- Test behaviour through `run_once` with `FixedClock` and the mock model: no sleeping, no SQL text, no internals.
- **Runner tests**: a due `prompt` Job creates a Session containing the prompt and a reply and a `JobRun` ending `answered`; no Episode is stored and the closer counter is unchanged; a Budget overrun is recorded with its Loop stop; a `safety_denied` run is recorded; a high-risk tool call is denied; a failing run is recorded `failed` without stopping other Jobs; a hung run is cut by the timeout; at most 3 run at once; a `consolidate` Job calls Consolidation and records counts; a Job disabled or removed before the Tick does not run.
- **Retention**: the 51st `JobRun` of a Job prunes the oldest and deletes its Session.
- **Recovery and shutdown**: a leftover `running` row becomes `interrupted`; cancelling with a run in flight records `interrupted` after the grace period.
- **RunStore contract suite** against both adapters.
- **Validation tests** for kind and prompt rules, and the SQLite `kind` column.
- **CLI tests** for `jobs add|list|remove|enable|disable` with an in-memory app; `scheduler` start and stop with a fast poll and cancelled loop.
- **Composition test**: `build_app` exposes `job_runner` wired with the scheduled Budget.
- Prior art: SHIP-329 `SessionCloser` tests, the 345 contract suites and `tests/e2e` chat on the mock model. `make check` passes, `june.scheduling` at least 80% covered.

## Out of Scope

Retries, leases and auto-disable. An unattended approval or allowlist for high-risk tools. Per-Job budgets or timezones. Any agent tool or HTTP route that creates Jobs. Changing the SessionCloser's every-N-sessions trigger. Notifying a user of a result (delivery is a later interface ticket).

## Further Notes

Linear: SHIP-346. Related: ADR 0017, ADR 0018, ADR 0011 (gates fail closed), ADR 0006, SHIP-329 (SessionCloser), SHIP-345 (not yet implemented).
