# ADR 0018: Scheduled runs go through the Chat service; Job kind and Job run records

- Status: accepted
- Amends: [ADR 0017](0017-scheduling-semantics.md) ("no run history"; "no CLI command creates Jobs")

## Context
ADR 0017 stops at claiming Jobs. Running them unattended raises questions that are hard to undo once Jobs and run records are stored: which path a run takes (and so which Gates apply), whether runs feed memory, how consolidation is scheduled, and what is recorded.

## Decision
- **Path**: a `prompt` run uses `ChatService.start_session` and `chat` with a dedicated Budget (default 10 steps, 50000 tokens, 120 s, applied by `with_agent_loop`) and a hard `asyncio.timeout` above it. No scheduling-specific route through the runtime, so Gate 1, the Tool gate and the reply gate all apply.
- **Unattended safety**: no change to the Gates. With no Approver, `high`-risk tool calls are denied in scheduled runs (ADR 0011).
- **Memory**: scheduled sessions are not ended through the Session closer. They store no Episode and do not count toward Consolidation, so a frequent Job cannot flood memory.
- **Kind**: `Job` gains `kind` (`prompt` or `consolidate`). A `consolidate` Job runs `Consolidate.execute(user_id)` with an empty prompt. One store, Tick, claim, record and log serve both. The Session closer's every-N-sessions trigger is unchanged.
- **Records**: a `JobRun` is written as `running` at start and updated at the end; leftovers from a crash are marked `interrupted` at the next scheduler start. It holds ids, outcome and times, never reply text (the reply stays in the Session). The last 50 per Job are kept and pruning deletes the Session.
- **Runner**: `JobRunner` in `scheduling`, polling (default 30 s), at most 3 concurrent runs, 30 s shutdown grace, started by `june scheduler`. `run_once(now)` is the test seam.
- **Creation**: an operator-only CLI `june jobs add|list|remove|enable|disable`. No tool, and no HTTP route, so the model still cannot create Jobs.
- **Failure**: at-most-once is kept. A failed run is recorded and logged; there is no retry and no auto-disable.

## Consequences
Scheduled work gets every existing safety check for free and one audit trail. Scheduled runs cannot use high-risk tools until an unattended approval design exists. A crash mid-run is visible as `interrupted` but the run is not repeated. Session storage per Job is bounded by the 50-run cap.

## Alternatives considered
- A scheduling-specific runtime entry point: duplicates gating and context logic.
- Ending scheduled sessions through the Session closer: floods Episodes and triggers Consolidation constantly.
- A built-in unstored consolidation task: a second mechanism with no history.
- Copying the reply into the run record: a second copy of model output.
- Retries or leases: see ADR 0017.
