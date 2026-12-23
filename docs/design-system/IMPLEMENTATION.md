# Implementation stages

> Superseded. The stage plan and folder layout now live in the [web specs](../specs/web-overview.md) and [build plan](../specs/web-build-plan.md). Do not build from the layout or stage numbers below.

The web app comes as new stages, S7 to S12, after the agent's S0 to S6. Nothing here changes S0, S1 or S1b. Each stage names the backend stage it needs, so S7 to S9 can start as soon as S1 and S2 are in, in parallel with S3 to S6.

Every stage ends with things you can check, like the agent stages do: Playwright screenshots of the five themes at 1440, 1024, 760 and 400px, plus the exit checks listed for that stage.

## Stack

| Concern | Choice |
| --- | --- |
| App | React 19 + TypeScript + Vite, with the React Compiler on |
| Styling | Tailwind v4, every value from `theme.css`, which is generated from this system's `tokens.json` |
| Primitives | Radix UI for menus, popovers, tabs and dialogs (focus, keyboard and ARIA come for free) |
| Server state | TanStack Query |
| UI state | Zustand (panels, theme, current tab, selected trace step) |
| Long lists | TanStack Virtual for the chat and the waterfall |
| Streaming | SSE from Hono, tokens batched to one render per animation frame |
| Diagram | Plain SVG with absolutely placed cards first. Move to React Flow only if runs need pan and zoom |
| Contracts | `packages/contracts`: Zod schemas shared by `apps/api` and `apps/web` |
| Fonts | IBM Plex Sans and Mono, self-hosted woff2 |
| Tooling | Biome (lint and format), Vitest, Playwright. Tauri is optional, in S12 |

## Layout

```
packages/
  contracts/            Zod schemas + inferred types: Message, ToolCall, Approval, TraceStep, Job, StreamEvent
  tokens/               build script: tokens.json → theme.css (+ a typed token list)
apps/web/src/
  domain/               plain TS: Thread, Message, TraceRun, rules (e.g. "an ask blocks Send"). Imports nothing.
  application/          use-case classes + ports (interfaces): SendMessage, AnswerAsk, LoadTrace, SwitchTheme
    ports/              IJuneApi, IChatStream, IThemeStore, IClock
  infrastructure/       classes that implement the ports: HttpJuneApi, SseChatStream, LocalStorageThemeStore
  presentation/         React function components and hooks only. Talks to use cases, never to fetch.
    shell/  chat/  visualize/  ui/   (ui/ = Button, MessageRow, Menu… the components in this system)
  main.tsx              the composition root: builds the classes, hands them to React through one context
```

The dependency rule matches the agent: inner layers never import outer ones. `domain` imports nothing, `application` imports `domain` and `contracts`, `infrastructure` implements `application/ports`, and `presentation` sees use cases through context. One composition root wires it all by hand, like `apps/*/main.ts` on the server.

## S7 · Web shell and themes

**Needs:** S1 (HTTP API and SSE exist).

Builds:
- `packages/contracts` with the first schemas (Thread, Message, StreamEvent). `apps/api` starts validating with them.
- `packages/tokens`: generates `theme.css` from `tokens.json` (one `[data-theme]` block per theme) and the Tailwind `@theme` mapping.
- `apps/web` skeleton with the four layers and the composition root.
- The shell: TitleBar (settings gear → Themes submenu), the tab strip with the Chat and Visualize icon switch, StatusBar with both panel toggles and the model chip, and both sidebars with × and ⌘B / ⌘⌥B.
- Responsive rules at 1100, 820 and 600px, sidebar overlays, and the theme saved in local storage.
- The `ui/` primitives: Button (all variants), Menu, Dot, Kbd.

Exit checks:
- Every screen renders in all five themes with no hard-coded colour (a Biome rule or grep finds no hex values outside `theme.css`).
- Panels open and close from the status bar and from the shortcuts, and the state survives a reload.
- Axe finds no serious issues in the shell.

## S8 · Read the chat

**Needs:** S1.

Builds:
- `GET /threads`, `GET /threads/:id/messages`, both typed by `contracts`.
- Tabs from threads (168px max, truncated, a dot for live or failed).
- MessageRow (YOU, JUNE with the `+ did / − cost` line), ToolRow, and the chord line.
- A virtualized chat list that keeps scroll position when you change tabs.
- Empty and loading states in June's voice ("Nothing on the wire yet.").

Exit checks:
- A 2,000-message thread scrolls at 60 fps.
- Switching tabs makes no extra network calls when the data is already cached.

## S9 · Send and stream

**Needs:** S1 (SSE), S2 (tool calls in the stream).

Builds:
- The Composer: the `⋯` menu (attach memory, run a tool, count the noise, Visualize next send), Enter to send, Shift+Enter for a new line.
- `SendMessage` use case: an optimistic YOU row, then `SseChatStream` feeds tokens to the JUNE row, batched per animation frame.
- Tool rows appear live as `tool_call` events arrive. Stop cancels the run (AbortController plus a server cancel).
- Reconnect after a dropped stream picks up from the last event id.

Exit checks:
- First token shows within 100 ms of the first SSE event.
- A 4,000-token reply streams without dropped frames (React profiler: under 16 ms a commit).
- Killing the API mid-stream shows an ERROR row and recovers on reconnect.

## S10 · Asks, warnings and errors

**Needs:** S2 (approvals), S4 (job failures and alerts).

Builds:
- AskRow wired to the approvals API: "Leave it" and "Delete" post a decision, and the row collapses into a tool row with the result.
- Send is blocked while an ask is open in that thread.
- AlertRow: WARN from Gate and world events, ERROR from tool and job failures.
- The warning and error counts in the status bar. Clicking one jumps to the row.

Exit checks:
- An approval answered in one tab updates every other open tab within a second.
- A scheduled run that hits "ask" shows a denied ERROR row, never an ASK row (it cannot pause).

## S11 · Memory and field report

**Needs:** S3 (memory list and delete), S4 (jobs).

Builds:
- Left sidebar: the routes list from threads, and "What June remembers" from the memory list API, with forget on each item.
- Right sidebar, the field report: THREAT and LEGS from the run's state, JOBS from `job_runs` (run, fail, wait).
- Live updates over the same SSE connection (`memory_changed`, `job_changed` events).

Exit checks:
- A forgotten memory disappears from the sidebar and from recall on the next turn (matches S3's check).
- A job that fails turns red in JOBS and adds one error to the status bar, not one per retry.

## S12 · Visualize

**Needs:** S2 (tool spans), S3 (recall in context). Adds one backend piece in this stage, not in an earlier one: a `trace_steps` read model over the existing traces.

Builds:
- `GET /runs/:id/trace` returning TraceStep[]: input, context, LLM calls (model, tokens in and out, latency, stop reason), tools, state writes, the reply, jobs.
- The diagram (TraceCard on the `diagram-bg` canvas, arrows in SVG), the waterfall, and the inspector panel with the model's output and the state change.
- "Visualize next send" from the composer menu opens the run live and fills in steps as they stream.
- Selection is shared: picking a card, a waterfall row or a tool row in chat selects the same step.

Exit checks:
- The trace for a run matches its OTel spans one to one.
- A live run draws each step within 200 ms of its event.

## Later, optional

- **Polish:** the full shortcut map and a shortcut sheet, reduced motion, a full screen-reader pass, bundle budget (under 200 KB gzipped for the first load).
- **Desktop:** wrap `apps/web` in Tauri for a native window (real traffic lights, menu bar, global shortcut). It needs no changes to the layers.
- **Feedback buttons** (S5) on JUNE rows: thumbs and "that's wrong", sent with the turn id.
