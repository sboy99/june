# ADR 0023: Metrics are delivered through context variables

- Status: accepted

## Context
SHIP-350 needs cost, latency and Gate decision metrics per run, with Sub-agent usage rolled into the delegating run. Model calls, tool calls and Gate decisions happen in four modules (`llm`, `runtime`, `safety`, `tooling`) that sit at or below the same level, so none may import another. Passing a `Metrics` object into every constructor would touch most of the code base and every test.

## Decision
`observability` (below all of those modules, above `shared`; see ADR 0007) owns a `Metrics` port with frozen record types, a no-op default and an in-memory adapter. The active `Metrics` and the current run's accumulator live in context variables, bound by `metrics_context` and `run_scope`, like Request context. Code records through `record_model_call`, `record_tool_call` and `record_gate_decision`, which write to both. Sub-agents run in tasks created inside the delegating run, so they inherit the same accumulator and roll up with no extra code; concurrent runs get separate accumulators. Model calls are timed by a `MeteredChatModel` decorator in `llm/adapters`, tool calls in `RegistryToolRunner`, and Gate decisions in `safety.application.decide`. The Chat service binds the run scope and logs one `run_metrics` line when it ends. Only the composition root builds the in-memory adapter (contract 4).

Cost uses operator-set prices in Settings; there is no built-in vendor price table.

## Consequences
- No constructor changes, and existing code and tests work with nothing bound.
- Records made outside a chat turn (the Session closer, `consolidate`) are dropped by the no-op recorder: they reach neither a run nor the bound `Metrics`.
- `delegate` latency includes the nested Sub-agent time, so tool latencies overlap and their sum can exceed the run time.
- The Session closer and `consolidate` Jobs are not agent-loop runs, so they emit no `run_metrics` line. A test pins this.
- Only `loop` and `sub_agent` are model purposes. The summarizer and judge are not `ChatModel` consumers and are not metered.
- The log redaction keeps `input_tokens` and `output_tokens` when they are plain numbers, since "token" otherwise marks a field as secret.
- Context variables are implicit: a reader must know that recording works through them.

## Alternatives considered
- Thread `Metrics` through every constructor: rejected, large diff and the same-level import limits make the Sub-agent rollup awkward.
- A global singleton: rejected, it cannot isolate concurrent runs or tests.
