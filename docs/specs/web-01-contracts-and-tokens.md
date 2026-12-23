# web-01 · Shared contracts and design tokens

## Problem Statement

The web app and the API must agree on the shape of every message, tool call, approval, schedule, memory and trace step. If each side writes its own types, they drift, and the drift shows up as runtime errors. The design system also lives in a separate artifact, so its colours and spacing will be copied by hand unless something turns them into code.

## Solution

Two workspace packages. `contracts` holds Zod schemas for everything that crosses the wire, and both apps import types from it. `tokens` reads the design system's `tokens.json` and generates `theme.css` (one block per theme) plus a Tailwind v4 `@theme` mapping. Components then use `bg-panel` or `text-muted`, never a hex value.

## User Stories

1. As a web developer, I want typed request and response shapes, so that a server change fails my build instead of my users.
2. As an API developer, I want to validate requests with the same schemas the web uses, so that both sides agree by construction.
3. As a developer, I want stream events (token, tool call, tool result, ask, warn, error, done) as one discriminated union, so that a switch over them is checked by the compiler.
4. As a developer, I want schedules, job runs, memories and trace steps defined now, so that later stages don't reopen the contract.
5. As a developer, I want `theme.css` generated from `tokens.json`, so that a design change is one file edit and a rebuild.
6. As a developer, I want all five themes in the CSS with Modest Dark first, so that it is the fallback.
7. As a developer, I want Tailwind utility names that match token names, so that the design system docs and the code use the same words.
8. As a designer, I want a failing build when a token is renamed and a component still uses the old name, so that nothing silently falls back.
9. As a developer, I want spacing, radius, size and breakpoint tokens too, not only colours, so that layout values aren't hand-typed.

## Implementation Decisions

- `contracts` exports one entry point per domain area: threads and messages, stream events, approvals, schedules and job runs, memory, traces. No single barrel.
- Every schema is a Zod object, and its TypeScript type is inferred from it. IDs are branded strings.
- The stream event union uses `type` as its discriminator. It carries a monotonically increasing `id`, so a client can resume from the last one.
- Schedules carry `cron`, `prompt`, `threadId`, `enabled` and `nextRunAt`, computed by the server. Job runs carry `status` (`running`, `ok`, `fail`, `denied`), `startedAt`, `durationMs` and `note`.
- Trace steps carry `kind` (`input`, `context`, `llm`, `tool`, `state`, `reply`, `job`), `startMs`, `durationMs`, `status`, key-value `rows` and optional `code`.
- `tokens` is a build script, not runtime code. The input is `docs/design-system/tokens.json`, read in place; there is no second copy. The outputs are `theme.css` and a `tokens.ts` list of names.
- Theme selector: `[data-theme="<id>"]` on `<html>`. Modest Dark's block also sits under `:root`.
- Half-step spacing tokens keep their `p5` names (`space-1p5`) to stay valid identifiers.
- The API adopts `contracts` for its existing S1 routes in this stage. That is a later-stage change on the server, not an edit to S1's plan.

## Testing Decisions

- Schema tests parse one valid and one invalid fixture per schema through the package entry points.
- A token test runs the generator on the checked-in `tokens.json` and asserts all five theme blocks and every token name are present.
- A snapshot of the generated `theme.css` catches unintended changes.

## Out of Scope

- Any React code.
- Syncing tokens automatically from the artifact; copying the file in is a manual step for now.

## Further Notes

Agent docs: in root `AGENTS.md`, add that wire shapes live in `packages/contracts` (change a schema first, then both apps), and that `theme.css` is generated (edit `tokens.json`, never the CSS).
