# Stage 4 spec: Background work, Schedules and sub-agents

Source: "Agent Build Stages" design doc, stage S4. Effort estimate: about 2 weeks, one engineer.
Vocabulary follows [GLOSSARY.md](../../GLOSSARY.md) (Schedule, Run, Job, Unattended, Sub-agent, Principal, Policy, Grant, Gate). Builds on [Stage 3](./stage-3-memory.md). Decisions: [ADR-0002](../adr/0002-modular-monolith-manual-di.md), [ADR-0005](../adr/0005-extraction-handoff-through-jobs-table.md), [ADR-0006](../adr/0006-runs-execute-in-the-worker.md).

## Goal

Both Schedules and sub-agents are Loops without a person watching, so they share one stricter rule: no Approval, risky tools denied (rule 3). june can run a prompt on a Schedule, report the result or a failure, and delegate a task to a capped sub-agent.

## Non-goals

No chat-app channels or push delivery (email, webhook). No multi-step workflows across Jobs. No per-Schedule Policy profile or way to widen the scheduler Policy. No direct "create schedule" endpoint. No async sub-agents. No Extraction from Runs or sub-agents. No live Eval.

## Decisions settled in the design interview

| # | Decision |
| - | -------- |
| 1 | Words: Schedule (recurring definition), Run (one firing, one Loop), Job (queue row), Unattended (no person to answer an Approval). "Cron job" is not used; the tool keeps the name `cronjob`. |
| 2 | Runs execute in the worker with its own Loop composition and no `ApprovalPause`. ADR-0006. |
| 3 | Each Run gets a fresh Session, channel `scheduler`, through the SessionManager. It records the origin Session of the Schedule's creator. |
| 4 | Delivery: the result is appended to the origin Session as an assistant message tagged as a scheduled result; the Run row is queryable. Failure alerts are an audit row plus a message in the origin Session. No push channel. |
| 5 | One fixed `scheduler` Policy: read-only tools allowed (`files.read`, `files.list`); `shell`, `files.write`, `browser` and MCP tools denied; budgets at half the user defaults. Gate 2 rewrites `ask` to `deny` for Unattended Principals. No per-Schedule profile. |
| 6 | Run Job id `schedule.run:<scheduleId>:<fireTimeUtc>`, inserted ignoring an existing id. After downtime at most one catch-up Run per Schedule, for the latest missed fire time, if within a 1-hour grace window; older misses are skipped and audited. Timezone per Schedule. |
| 7 | Schedules are created only through the `cronjob` tool (high risk, `ask` by default), denied to the scheduler and subagent Principals. Cap: 20 active Schedules per user. Minimum interval 15 minutes. One concurrent Run per user. |
| 8 | `delegate_task` runs a child `LoopRunner` synchronously inside the parent's Tool call: Principal `subagent`, same `session_id`, isolated context (task text only), child trace span, depth 1 (no `delegate_task` for sub-agents). |
| 9 | Child Grant is the intersection of the parent's Grant and the `subagent` Policy; a deny from either wins. Child budgets are at most 50% of the parent's remaining budget, and all child spend is charged to the parent's `BudgetTracker`. |
| 10 | A sub-agent is always Unattended: its `ask` becomes `deny`, even under a user parent. |
| 11 | A `Scheduler` in the worker with an injected clock calls `tick(now)` every 15 s: select Schedules with `next_run_at <= now`, insert the Run Job and advance `next_run_at` in one transaction. croner only computes the next fire time. A `scheduler.tick` lease lock avoids double ticking; the deterministic Job id keeps it safe regardless. |
| 12 | Failure: a Loop failure of the machinery is retried (3 attempts); a budget Stop reason and exhausted attempts are alerted once and not retried; a Gate 2 denial of a risky tool lets the Run finish but alerts once with a summary. At most one alert per Run, through `IAlerter` (core), implemented by `AuditSessionAlerter`. |
| 13 | A Run recalls Memories; Extraction skips it (already true for non-`user` Principals); its result message is not learned from. |
| 14 | Storage: `schedules` and `runs` tables; a sub-agent's Tool calls are stored with the child Envelope and a `parent_tool_call_id`, its messages are not stored, and only its final answer returns to the parent as an untrusted wrapped result. |
| 15 | Surface: `GET`, `DELETE`, `PATCH` (pause or resume) on `/schedules`, `GET /runs`, and CLI `schedules` and `runs`. |

## Deliverables

### D1. Core and storage (`src/core`, `src/store`)
`Schedule` and `Run` types; `IScheduleRepository`, `IRunRepository`; `IAlerter`; `RUN_JOB` and `runJobId(scheduleId, fireTime)`; `RunPayload`. Migration 0006: `schedules`, `runs`, `tool_calls.parent_tool_call_id`. SQLite and in-memory repositories pass one contract.

### D2. Policies (`src/config`, `src/guard`)
`scheduler` and `subagent` Policies in the checked-in policy file; budgets from config. Gate 2 rewrites `ask` to `deny` for Unattended Principals, with a `tool.denied` audit row. Grant intersection helper.

### D3. Scheduler and Runs (`src/scheduler`, `apps/worker`)
`Scheduler` (tick, catch-up, caps, minimum interval), `RunJobHandler` (create Session, run the Loop, deliver, alert, skip a deleted or paused Schedule), `AuditSessionAlerter`, one-concurrent-Run-per-user check, worker composition of the Loop (ADR-0006).

### D4. `cronjob` tool, API, CLI (`src/tools`, `apps/api`, `apps/cli`)
`CronjobTool` (create, list, delete; Gate 1 redaction of the stored prompt; cron and timezone validation; caps), schedule and run routes, CLI commands.

### D5. `delegate_task` (`src/tools`, `src/loop`)
`DelegateTaskTool`, child budget slicing and charging in `BudgetTracker`, child Envelope and trace span, `parent_tool_call_id`.

### D6. Evals (`evals/tasks`)
Hard, with `FakeModelGateway` and a fake clock.

### D7. Docs
`architecture.md`, `diagram.md` (scheduler section), this spec in the specs list, GLOSSARY.

## Exit criteria

Hard (all in CI, blocking):

1. A Schedule fires within one minute of its time across a restart, exactly once.
2. A risky Tool call in a Run is denied and alerts once; the Run still finishes.
3. A sub-agent cannot exceed its parent's budget or Grant; its `ask` is denied.
4. A failing Run produces one alert, not one per retry.
5. `cronjob` is denied to the scheduler and subagent Principals; the 20-Schedule cap and the 15-minute minimum are enforced.
6. A Run's result reaches the origin Session; a deleted or paused Schedule's queued Job skips itself.
7. Rule 1: every `schedules`, `runs` and child `tool_calls` row has `user_id`; another user's Schedules are never listed or deleted.
8. Chat works with the worker stopped.
9. dependency-cruiser passes: `scheduler` imports only `@june/core`.

No live Eval.

## Deferred (and where it lands)

| Item | Stage |
| ---- | ----- |
| Chat-app channels, push delivery | later |
| Per-Schedule Policy profile, widening the scheduler Policy | later, human-reviewed |
| Extraction for Run and sub-agent Turns | if wanted |
| Async sub-agents, multi-step workflows across Jobs | later |
| Direct "create schedule" endpoint | if wanted |

## Ticket split (stacked, one PR per issue)

1. #72 Core contracts and storage for Schedules and Runs: D1
2. #73 Unattended Policies and the Gate 2 rewrite: D2 (starts immediately, parallel to 1)
3. #76 A Schedule fires a Run and delivers the result: D3 without alerts, ADR-0006, on 1 and 2
4. #74 A failing Run alerts exactly once: D3 alerts, on 3
5. #75 The agent creates a Schedule: D4 tool, on 3
6. #77 The user manages Schedules and sees Runs: D4 API and CLI, on 1
7. #78 The agent delegates a task to a sub-agent: D5, on 1 and 2
8. #79 Hard Evals: D6, on 3, 4, 5, 6 and 7

Slices 1 and 2 can start together; 6 and 7 once their blockers merge; 4 and 5 once 3 merges.
