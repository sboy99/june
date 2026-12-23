# web-03 · The api package: one client, two adapters

## Problem Statement

Every feature needs June's data, and the real server is still being built stage by stage. If features call `fetch` directly, network details spread everywhere, and nothing can be built or tested until the backend stage behind it exists.

## Solution

A single `api` package is the only code that talks to the network. It exposes one `JuneClient` interface with two adapters. The HTTP adapter talks to Hono over REST and SSE. The fake adapter runs entirely in memory, built from the prototype's simulated agent. Features build and test against the fake today and run against HTTP as each backend stage lands.

## User Stories

1. As a feature developer, I want one typed client for threads, messages, approvals, schedules, job runs, memory and traces, so that I never write a URL.
2. As a feature developer, I want to build my screen before its backend stage exists, so that web and server work run in parallel.
3. As a tester, I want a fake that streams tokens, tool calls, asks, warnings and errors like the real thing, so that my tests cover real behaviour.
4. As a tester, I want to seed the fake with my own threads and memories, so that each test starts from a known state.
5. As a developer, I want responses validated against `contracts`, so that a malformed server reply becomes a clear error, not a crash three components away.
6. As a user, I want a dropped stream to reconnect and pick up where it left off, so that I don't lose a reply.
7. As a developer, I want errors mapped to a small set (network, unauthorized, not found, validation, server), so that the UI can show the right row.
8. As a developer, I want React hooks for the client and its queries, so that caching and invalidation work the same way everywhere.
9. As a developer, I want to switch adapters with one setting, so that I can demo the app with no server.

## Implementation Decisions

- Entry points:
  - `client.ts` exports `createHttpClient({ baseUrl, fetch? })`.
  - `fake.ts` exports `createFakeClient({ seed?, clock?, speed? })`.
  - `react.ts` exports `ApiProvider`, `useJuneClient`, and the query key factory.
- `JuneClient` is grouped by area: `threads`, `messages`, `stream(threadId, { lastEventId, signal })` returning `AsyncIterable<StreamEvent>`, `approvals`, `schedules`, `jobRuns`, `memory`, `traces`.
- Every response is parsed with the matching `contracts` schema inside `api`. Callers receive typed values or a `JuneError`.
- The SSE parser, retry with backoff, and resume via `Last-Event-ID` stay private in `lib/`.
- TanStack Query keys come from `api`, so that invalidation after a mutation is decided in one place.
- The fake ports the prototype's decision logic: remember, schedule (natural-language cron), delete leading to an ask, count the noise, route, and help. It emits the same stream event union as the server. Its clock and speed can be injected, so tests run instantly.
- HTTP in this stage covers threads and messages (S1). Other areas throw `not implemented` on HTTP until their stage.
- `main.tsx` picks the adapter: `VITE_JUNE_API=fake` or a base URL.

## Testing Decisions

- One contract test suite runs against both adapters: the fake always, and HTTP against a local server in CI once S1 is up. That suite is what keeps the fake honest.
- Stream tests: event order, resume after a forced disconnect, abort via `signal`.
- Error mapping tests use a stub `fetch` passed into the HTTP adapter.

## Out of Scope

- Auth UI (rate limits and auth are S1b on the server).
- Offline caching beyond TanStack Query's memory cache.

## Further Notes

Agent docs: in `apps/web/AGENTS.md`, add that only `api` touches the network, and that a new endpoint needs its fake implementation in the same change.
