# web-05 · Threads and reading the chat

## Problem Statement

People come back to June to read what she said: the route, the warning, the tool that failed. They need to find the right conversation fast and read it in June's flat, log-like rows. Long threads must still scroll smoothly.

## Solution

`threads` turns the server's threads into tabs and the Routes list. `chat` renders one thread as the design system's rows: YOU, JUNE with its `+ did / − cost` line, grouped tool rows, WARN, ERROR, and the chord line, in a virtualized list. This stage is read-only; sending comes in web-06.

## User Stories

1. As a user, I want my open threads as tabs, capped at 168px and truncated, with the full title on hover, so that many fit.
2. As a user, I want a green dot on the live thread and a red dot on one with a failed job, so that I see state at a glance.
3. As a user, I want to open, close and create threads from the tabs, and undo a close, so that tabs are cheap.
4. As a user, I want the Routes list in the left panel sorted by last activity, with age on the right, so that I can find older threads.
5. As a user, I want the active thread remembered across reloads, so that I land where I was.
6. As a user, I want YOU rows on the panel colour and JUNE rows on the background with an accent label, so that I can tell who spoke.
7. As a user, I want June's paragraphs spaced and her `+ did / − cost` line under them, so that the outcome stands out.
8. As a user, I want tool calls grouped above the reply they fed, in mono, with tick or cross and duration, so that I see the work without the noise.
9. As a user, I want WARN rows in yellow and ERROR rows in red, so that I spot them while scrolling.
10. As a user, I want the chord line after a quiet moment, so that June still sounds like June.
11. As a user, I want a 2,000-message thread to open and scroll smoothly, so that history never slows me down.
12. As a user, I want switching tabs to keep each thread's scroll position, so that I don't lose my place.
13. As a user, I want an empty thread to say "Nothing on the wire yet." instead of a blank screen, so that I know it's empty, not broken.
14. As a phone user, I want row labels above the text and timestamps hidden, so that text gets the full width.
15. As a user, I want clicking a tool row to open that step in Visualize, so that I can see what it did (wired fully in web-10).

## Implementation Decisions

- `threads` interface:
  - `ThreadTabs` and `RoutesList` (components for the shell's slots).
  - `useActiveThread()` returns `{ thread, setActive }`.
  - `useThreadActions()` returns create, close (with undo), and rename.
- The active thread id lives in the `threads` store, saved locally. The thread list comes from `api` queries.
- Tab dot state is derived: `live` when a run is in progress or the thread is marked live, `fail` when the latest job run for it failed. Until web-09 it reads only what the thread payload carries.
- `chat` interface: `ChatView` only in this stage (`useChatStatus` arrives in web-07). Row components stay private in `lib/`.
- Rendering: TanStack Virtual with dynamic row heights. Consecutive tool rows group into one block. Scroll position is cached per thread id.
- Messages are fetched in pages, newest first, loading older pages on scroll up.
- The tool-row click goes to `#visualize` with the run and step ids in the visualize store; until web-10 it only switches the view.

## Testing Decisions

- Tests run on the fake client, through `ChatView` and `ThreadTabs`: render a seeded thread and assert the rows by role and text (YOU, JUNE, tool, WARN, ERROR).
- Grouping test: three consecutive tool rows render in one group.
- Performance check in Playwright: a 2,000-message seed scrolls end to end without long tasks over 50 ms.
- Tab tests: close with undo; reload keeps the active tab.

## Out of Scope

- The composer and streaming (web-06).
- Answering asks (web-07).
- Status bar counts (web-07).

## Further Notes

No agent doc changes in this stage.
