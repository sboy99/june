# Trace IDs through every layer (SHIP-349)
Status: resolved
Linear: SHIP-349 (project June). Branch: `factory/trace-ids-through-every-layer`.

## Problem Statement
SHIP-311 gave every log line a `trace_id`, but only `ChatService.chat` mints one, so anything outside a Chat turn (scheduler job runs, consolidate jobs) is untraced, and the interface does not own the trace. Model calls, tool calls and Gate decisions are single log lines with no duration, no parent and no way to see one request as a tree.

## Solution
Add a stdlib span primitive to `june.observability`. The interface edge (CLI `ask`, each `chat` turn, each scheduler job run) binds a `trace_id`; `ChatService.chat` reuses a bound one and mints only when none is bound. The agent loop wraps each `ChatModel` call, each tool execution and each Gate decision in a span. A span logs one JSON line when it finishes.

## User Stories
1. As an operator, I want one `trace_id` on every line of a CLI turn, from the interface down to adapters, so I can follow it.
2. As an operator, I want a span line per model call, tool call and Gate decision with `span_id`, `parent_span_id`, `name`, `duration_ms` and `status`, so I can see where time went.
3. As an operator, I want a failing operation to log `status: error` and the span still close.
4. As an operator, I want scheduler job runs to carry their own `trace_id`.
5. As a security reviewer, I want span attributes to go through redaction and prompts, tool arguments and outputs to appear only as size and hash (`content_fields`) at INFO.
6. As a runtime author, I want nested spans to get their parent automatically and concurrent requests to keep separate traces.
7. As a maintainer, I want Span and Span id in the glossary.

## Implementation Decisions
- **Span primitive**: `observability.span(name, **attrs)` context manager (sync `with`, usable inside async code). New `span_id` from `new_trace_id`-style id generation (shared `IdGenerator`). The current span id and parent live in a context variable, restored on exit even on error. On exit it logs one INFO line, message `span`, with extra fields `span_name`, `span_id`, `parent_span_id`, `duration_ms`, `status` (`ok`/`error`) and attributes; on error also `error_type` (exception class name only, never the message), then re-raises. Duration uses a monotonic clock. Immutability: bindings are restored, never mutated. Only stdlib and `june.shared`.
- **Trace origin**: a public helper in `observability` (e.g. `ensure_trace`) binds a fresh `trace_id` unless one is already bound. CLI `ask`, each `chat` turn and each scheduler job run use it at the interface edge; `ChatService.chat` also uses it, so it reuses a bound id and mints one otherwise.
- **Spans**: names `model.call` (attrs: model-independent, prompt `content_fields`-style size/hash, step, attempt count not needed), `tool.call` (attr `tool` name, arguments digest, result size/hash), `gate.decision` (attrs `gate`, `decision`, `risk`; subject digest only). Existing log lines stay.
- **Layering**: no `.importlinter` change, no new settings, no vendor SDKs, no outbound headers.
- **Glossary**: add `Span` and `Span id` [observability] in the same PR. No ADR (nothing contradicted); the PR notes stdlib spans were chosen over OpenTelemetry.

## Testing Decisions
- Drive the public `june.observability` API and the existing e2e seam (mock model, CLI): capture the log stream, parse JSON lines, assert on observable content. No private attributes.
- Tests: span line fields and nesting/parent; error status and re-raise; restore on exit; async concurrency isolation; redaction and no raw text in span lines; interface-minted trace reused by ChatService; scheduler job run has its own trace; e2e CLI turn with a tool call shows one `trace_id` across model, tool and gate spans with correct parents.
- Done when `make check` passes and coverage on new code is at least 80%.

## Out of Scope
OpenTelemetry or any exporter; outbound trace headers; root spans per turn or session; metrics; log sinks other than stderr; changes to `.importlinter`.

## Decisions made autonomously
- Span line is a normal INFO log record with extra fields (reuses the JSON formatter and redaction) rather than a new sink.
- Span ids come from the shared `IdGenerator`.
- Only the exception class name is logged on error, to avoid leaking messages.
- The `model.call` and `tool.call` spans (and `gate.decision`) use a new `content_digest` helper (size and hash, never text, even at DEBUG) instead of `content_fields`, because an existing e2e test requires tool arguments to never appear in logs at any level.
- `gate.decision` spans carry `gate`, `decision`, `risk` like the existing decision log line, so test helpers that list decision lines now skip `message == "span"`.
- The tool span is opened in the agent loop (around `ToolRunner.run`), only for known tools; unknown tools get no span. The model span is per attempt with an `attempt` attribute.
- (Superseded by review round 1, ticket 08.) The Session closer now binds its own trace.
- Scheduler: `ensure_trace` wraps the whole job run, including consolidate jobs.
- Ticket 07: the e2e test now asserts equality of the tool Gate span parent with `tool.call`; the code already satisfied it, so no production change.
- Ticket 08: `SessionCloser` takes an optional `ids` (wired from composition) and runs each background close under `ensure_trace(ids)`. The closer trace is separate from the turn trace when the CLI ends the Session after the turn; the e2e test therefore asserts no null `trace_id`, not a single trace.
- Nit: `test_runtime_chat.py` now uses the public `ChatService.with_agent_loop` instead of `object.__setattr__`. The other two nits got no ticket and no change.

## Review round 1
Found: 0 blockers, 2 should-fix, 3 nits. `make check` green.
- Should-fix (ticket 07): the e2e test accepts `parent_span_id` of `None` for the tool Gate span, so it does not prove parenting under `tool.call`. Decision: tighten to equality.
- Should-fix (ticket 08): the Session closer's background work (`memory_write` Gate) logs `trace_id: null`, and the e2e test filters those lines out. Decision: the spec wants a trace from interface to adapter, so the closer binds its own trace (via `ensure_trace`) and the filter is removed.
- Nits (no ticket): `object.__setattr__` on a private attribute in `tests/unit/test_runtime_chat.py`; CLI `ensure_trace()` uses the default id generator while the runtime passes its own; a denying Gate span logs `status: ok` by design (decision is data), worth a one-line doc note.

## Review round 2
Found: 0 blockers, 0 should-fix, 3 nits. Both round-1 fixes verified; `make check` green (1602 passed, 10 skipped).
- Nits (no ticket): spec heading spacing (fixed); assert the closer's `memory_write` lines share one trace id; CLI `ensure_trace()` uses the default id generator while the runtime and closer use the injected one.
