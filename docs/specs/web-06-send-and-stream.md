# web-06 · Send and stream

## Problem Statement

Talking to June is the core of the product. A reply that appears all at once after several seconds feels dead, and a stream that re-renders on every token feels janky. The user also needs to see the tools June runs as she runs them, and to stop her mid-reply.

## Solution

The composer sends a message, which shows at once as an optimistic YOU row. The `api` stream feeds events into the thread: tool rows appear in a running state and settle when they finish, and June's reply streams in with tokens batched to one render per animation frame. Send turns into Stop while June works. The ⋯ menu adds memory chips and quick actions.

## User Stories

1. As a user, I want my message to appear the moment I press Enter, so that the app feels instant.
2. As a user, I want Shift+Enter to add a line, so that I can write longer messages.
3. As a user, I want the input to grow up to five lines and then scroll, so that long messages stay readable.
4. As a user, I want to see each tool June calls appear as running and then tick or fail, so that I know what she's doing.
5. As a user, I want June's reply to stream in smoothly with a caret, so that I can start reading early.
6. As a user, I want Send to become Stop while June works, and Stop to cancel the run, so that I'm in control.
7. As a user, I want a stopped run to end with a clear ERROR row ("Stopped. Nothing after this point ran."), so that I know the state.
8. As a user, I want the ⋯ menu to attach a memory as a chip, insert `route.plan`, count the noise, schedule this message, and turn on "Visualize next send", so that context and tools are one click away.
9. As a user, I want each menu item's shortcut shown, so that I learn them.
10. As a user, I want a dropped connection to resume the reply without duplicates, so that a flaky network doesn't cost me the answer.
11. As a user, I want a failed send to show an ERROR row with Retry, so that I don't retype.
12. As a user, I want the chat to stay pinned to the bottom while June streams, unless I've scrolled up, so that I can read back without being yanked down.
13. As a user, I want the tab to show an accent dot while June is thinking, so that I can tell from another tab.
14. As a user, I want the first thread message to name the tab, so that new threads get useful titles.

## Implementation Decisions

- `chat` owns a per-thread run controller in `lib/`. It calls `api.messages.send`, then consumes `api.stream` with an `AbortSignal`.
- Stream events update one TanStack Query cache entry per thread. Token events are buffered and flushed once per `requestAnimationFrame`, never one state update per token.
- Optimistic YOU rows carry a client id and are reconciled with the server id on acknowledgement.
- Tool rows have three states: `running`, `ok`, `fail`.
- Stop aborts the stream and calls the server's cancel endpoint; the server confirms with a `done` event marked cancelled.
- Resume uses the last stream event id stored per thread; the `api` package handles reconnect. `chat` deduplicates by event id.
- Pinned scrolling: auto-scroll only when the user is within 80px of the bottom.
- Memory chips are sent as structured `attachments` on the message (contract added in web-01), not as `@text`.
- "Schedule this…" navigates to `#schedules` with the message prefilled (the form arrives in web-09; until then the item is disabled). "Visualize next send" is disabled until Visualize can show a run.
- Shortcuts, all through `shortcuts` (Ctrl+Shift off a Mac): ⌘⇧E (attach memory), ⌘⇧L (route.plan), ⌘⇧X (count the noise), ⌘⇧K (schedule this), ⌘⇧Y (visualize next send). Browsers or macOS keep ⌘M, ⌘R, ⌘N and ⌘⇧V for themselves.

## Testing Decisions

- Tests on the fake client with an injected clock: send, assert the optimistic row, advance the clock, assert tool rows go from running to ok, assert the streamed text ends correctly.
- Render-count test: streaming 4,000 tokens commits no more than one render per animation frame.
- Abort test: Stop mid-stream leaves partial text plus the stopped ERROR row, with no further events.
- Resume test: force a disconnect in the fake; the final text has no duplicates.
- Playwright: first token visible within 100 ms of the first event against the fake.

## Out of Scope

- Ask rows and their buttons (web-07).
- Editing or deleting sent messages.
- File attachments.

## Further Notes

Agent docs: in `apps/web/AGENTS.md`, add that streaming updates batch to one render per animation frame, and state is never set per token.
