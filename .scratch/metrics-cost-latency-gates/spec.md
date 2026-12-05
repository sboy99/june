# Metrics for cost, latency and gate decisions (SHIP-350)

Status: ready-for-agent
Linear: SHIP-350 (P7.2)

## Problem Statement

Operators cannot tell what a run cost, how slow each model or tool call was, or how often the Gates allow, deny or ask. `Usage` is produced per model call but never aggregated; latency and Gate decisions only exist as individual log lines.

## Solution

A `Metrics` port in `observability` records three kinds of facts: model-call latency and tokens, tool-call latency, and Gate decision counts. An in-memory adapter keeps them and exposes `snapshot()`. Each run (one agent-loop run, with Sub-agent usage rolled into its parent) accumulates tokens and cost, and ends by emitting one `run_metrics` structured log line. Cost uses operator-set per-million-token prices from Settings.

## User Stories

1. As an operator, I want input/output tokens per run, so I can see what a run used.
2. As an operator, I want cost per run from prices I configure, so I can track spend without a stale vendor price table.
3. As an operator, I want latency per model call (labelled by model and purpose), so I can find slow models.
4. As an operator, I want latency per tool call (labelled by tool), so I can find slow tools.
5. As an operator, I want counts of Gate decisions by gate and decision (`allow`/`deny`/`ask`), so I can see how the Gates behave.
6. As an operator, I want Sub-agent usage rolled into the run that delegated, so run cost is complete.
7. As an operator, I want one `run_metrics` log line at the end of each run, so I can aggregate with log tooling.
8. As a security reviewer, I want metrics and the log line to carry no prompt, tool output or argument content, so nothing sensitive leaks.
9. As a developer, I want a `snapshot()` on the in-memory adapter, so tests and future exporters can read values.
10. As a developer, I want metrics to be a no-op when nothing is bound, so existing code and tests need no change.

## Implementation Decisions

- `observability` gains `metrics.py` (port `Metrics`, frozen value types) and an in-memory adapter file. It imports only stdlib and `june.shared` (ADR 0007). The port lives in `observability` because every module above it already imports observability; no module imports the adapter (contract 4: only composition builds it).
- Delivery without constructor churn: like Request context, the active `Metrics` and the current run accumulator are held in context variables (bound/restored by a context manager), default a no-op recorder. Sub-agents run inside the delegating run's context, so rollup is automatic and concurrent runs stay isolated.
- Model metering: a `MeteredChatModel` decorator in `llm/adapters/` wraps any `ChatModel`, times each call and records `Usage`, with labels `model` and `purpose` (`loop`, `sub_agent`). Composition wraps each ChatModel it hands out with its purpose. Every metered call adds to the run's tokens and cost. The summarizer and judge are not `ChatModel` consumers, so they are not metered.
- Tool latency: recorded around tool execution in `RegistryToolRunner` (label `tool`, plus `outcome` ok/error). Gate decisions: counted inside the shared Decision step (`decide`), labels `gate`, `decision` (after policy normalisation, so `ask` that becomes `deny` counts as `deny`).
- Cost: new Settings `llm_input_price_per_mtok` and `llm_output_price_per_mtok` (USD per million tokens, `>= 0`, optional). Cost = tokens/1e6 × price, computed in a pure `runtime`/`observability` domain function. If either price is unset, cost is omitted (None) and tokens still reported. Mock provider costs 0.
- Run boundary: the Chat service turn and scheduled Job run each bind a fresh run accumulator and emit `run_metrics` on exit (including on error/cancel) with: `input_tokens`, `output_tokens`, `cost_usd` (or null), `model_calls`, `tool_calls`, per-model and per-tool latency summaries (count, total, max, in seconds), and gate decision counts. Fields go through the existing logging redaction.
- Docs: glossary entries (Metrics, Run metrics), new ADR 0023, `ARCHITECTURE.md` module map update.
- Immutability: value types are frozen dataclasses; the in-memory adapter owns its mutable counters privately behind a lock-free asyncio-safe (single event loop) design.

## Testing Decisions

- Tests exercise external behaviour only: record via port then `snapshot()`; decorator with the mock/fake ChatModel and a fake clock; gate counts via real Gates with fake classifiers; run line via captured log stream (reuse the logging test stream helper).
- Contract/arch: `make check` including `make arch` must pass.
- Fake clock/monotonic timer injected so latency is deterministic (use the shared clock if it offers monotonic time, otherwise a small injectable timer).

## Out of Scope

Prometheus/OpenTelemetry, a `june metrics` command, persistence across processes, a built-in vendor price table, per-Session totals, embedder/memory call metrics.

## Acceptance Criteria

1. After a run on the mock model, `snapshot()` shows input and output tokens, model-call latency and tool-call latency.
2. Gate allow/deny/ask counts match decisions made.
3. With prices set, cost equals tokens × price; with no prices, cost is absent.
4. The `run_metrics` line contains no raw content and passes redaction.
5. `make check` passes.

## Decisions made autonomously

- Metrics delivered via context variable (default no-op) instead of constructor injection, to avoid touching every constructor and to give Sub-agent rollup for free. Rejected: threading `Metrics` through every module (large diff, same-level import limits).
- `ask` normalised to `deny` is counted as `deny`, matching what actually happens (ARCHITECTURE: "ask is treated as deny").
- `embedder` calls are not metered (not in the issue).

## Review round 1

Reviewer: 0 blockers, 6 should-fix, 6 nits. `make check` passed (1606 passed).

Decisions:
- Summarizer and judge are not `ChatModel` consumers today, so metering them is out of scope. The spec was wrong to list them: `ModelPurpose` is trimmed to `loop` and `sub_agent` (spec, ADR 0023, glossary, code).
- Session closer and `consolidate` Jobs emit no `run_metrics` on purpose (they are not an agent-loop run). Stated in the spec and covered by a test asserting no line.
- Cancel and loop-error paths need tests; the `finally` log must not mask the original exception.
- The priced-cost e2e test must not poke private fields.

Fix ticket: `issues/05-review-round-1-fixes.md`.

Nits (not ticketed): redaction exemption scope, redaction of tool names containing "token" in latency keys, `metrics=None/prices=None` forwarding in `with_agent_loop`, `except BaseException` in `MeteredChatModel` (intended), model label from one setting, single-event-loop safety only documented.

## Review round 2

Reviewer: 0 blockers, 3 should-fix, 8 nits. `make check` passed (1611 passed).

Decisions:
- ADR 0023 wording contradicted the code: records made outside a chat turn (closer, consolidate) are dropped by the no-op recorder, not sent to the bound `Metrics`. The code is right (spec: only agent-loop runs); fix the ADR.
- Private-field pokes in the new e2e tests are brittle; use public wiring.
- Cheap nits taken along with the fixes: type `ToolCallRecord.outcome` with `ToolOutcome`, revert the unrelated `model_config` reformat in `config.py`, one doc line that `delegate` latency includes nested Sub-agent time so tool latencies overlap.
- Other nits (redaction exemption scope, name-keyed latency maps, `ok` not read, model label) stay as nits.

Fix ticket: `issues/06-review-round-2-fixes.md`.

## Review round 3

Reviewer: zero blockers, zero should-fix. `make check` passed (1611 passed, 10 skipped). Loop ended.

Remaining nits (not ticketed): `ModelCallRecord.ok` never read; tool/model names used as latency dict keys can be masked by redaction if they contain "token"/"secret"; `__all__` ordering; model label from `settings.llm_model` only; `metrics`/`prices` default `None` forwarding in `with_agent_loop`.
