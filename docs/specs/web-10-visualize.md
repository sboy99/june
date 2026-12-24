# web-10 · Visualize

## Problem Statement

When June gives a strange answer, users and developers need to see why: what context she built, what the model was asked, which tools ran, what came back, and what she wrote to memory. Raw traces are unreadable. The design already shows the answer, a diagram of steps with a timeline and an inspector, but there is no data source shaped for it.

## Solution

A `trace_steps` read model on the server turns a run's existing traces into ordered steps: input, context, LLM calls, tools, state writes, the reply, and jobs. The Visualize view draws them as trace cards on a canvas, a waterfall timeline below, and an inspector on the right. A live run fills in step by step. Picking a card, a waterfall row or a tool row in chat selects the same step.

## User Stories

1. As a user, I want to see the latest run of the current thread as a chain of steps, so that I understand how June got to her answer.
2. As a user, I want LLM calls, tools and state writes coloured by kind, so that I can read the chain at a glance.
3. As a user, I want a timeline showing when each step started and how long it took, so that I see where the time went.
4. As a user, I want to click a step and see its details (model, tokens in and out, latency, stop reason, the model's output, the tool result, the state change), so that I can debug it.
5. As a user, I want to pick any earlier run of the thread from a list, so that I can look back.
6. As a user, I want clicking a tool row in chat to open Visualize on that step, so that I go from symptom to cause in one click.
7. As a user, I want "Visualize next send" to open this view and fill it in live as the run happens, so that I can watch June think.
8. As a user, I want a failed step outlined in red, so that I find the failure first.
9. As a user, I want the gate verdicts (Gate 1 to Gate 4) shown on the steps they guard, so that I can see what was allowed or denied.
10. As a user on a narrow screen, I want the inspector below the diagram, so that nothing is cramped.
11. As a developer, I want the steps to match the run's OTel spans one to one, so that the view never lies.

## Implementation Decisions

- Server side (a later agent stage, not S0 or S1): a `trace_steps` read model built from the existing traces, exposed as `GET /runs/:id/trace` and `GET /threads/:id/runs`. Live steps arrive as `trace_step` stream events. The web never writes it.
- `visualize` entry point: `index.ts` exports `VisualizeView`. Selection (run id, step id) lives in a Zustand store inside `visualize`.
- To let chat set the selection without importing `visualize`, the app layer passes a `openInVisualize(step?)` callback into `ChatView`, where `step` is `{ traceId, callId }`: not a step name, as names repeat when a tool runs twice. With no step, as after "Visualize next send", the newest run shows. This keeps the only feature-to-feature imports at the three listed in the plan.
- A `trace_step` event carries the `traceId` and a whole `TraceStep`, which replaces the one with the same id. `chat` reads the Turn's stream, also while Visualize is the view, and writes the steps into the traces queries; those are read again when the Turn ends.
- The diagram is plain SVG and absolutely placed cards wrapping in rows, with arrows between. React Flow is deferred until runs need pan and zoom.
- Waterfall bars: left = start / total, width = max(duration / total, a minimum). The colours match the cards: LLM accent, tool green, state orange, other muted, failed red.
- The inspector shows key-value rows and one code block per step, as text, never as HTML.
- Visualize reads the active thread through `threads` (one of the three allowed feature imports).

## Testing Decisions

- On the fake client: send a message; `VisualizeView` shows input, context, LLM call, tool, LLM call, state write and reply in order, with matching durations.
- Live test: with "visualize next send" on, steps go from pending to running to done as the fake clock advances.
- Selection test: clicking a waterfall row selects the same card and updates the inspector.
- Chat link test: clicking a tool row lands on Visualize with that step selected.
- Against HTTP: one seeded run's steps equal its OTel spans one to one.

## Out of Scope

- Comparing two runs side by side.
- Editing and replaying a run.
- Pan and zoom.

## Further Notes

Agent docs: in root `AGENTS.md`, add that `trace_steps` is a read model over traces, and the web app never writes it.
