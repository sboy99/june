# June web app: structure and build plan

Copy of the [build plan doc](https://claude.ai/artifact/JsGxNdV4cbwiHnr8h6pYUk), so agents can read it. Where a stage spec and this page differ, the stage spec wins.

The web app is deep modules under `apps/web/src/packages/`, plus a thin app layer that wires them together. Each package exposes a few small entry points at its root and hides everything else in `lib/`. dependency-cruiser fails the build on any deep import.

- Packages are cut by capability, not by technical layer. `chat`, `schedules` and `memory` each own their data hooks, logic and components.
- One seam really varies: the June API. `api` has two adapters, HTTP/SSE and an in-memory fake built from the prototype's simulated agent. Every package's tests run on the fake.
- `packages/contracts` (Zod schemas shared with the server) and `packages/tokens` (`tokens.json` to `theme.css`) sit outside the web app.

## Folder structure

```
june/
  packages/
    contracts/     Zod schemas: Thread, Message, StreamEvent, Approval, Schedule, JobRun, Memory, TraceStep
    tokens/        build script: tokens.json -> theme.css + Tailwind @theme
  apps/
    api/           Hono server
    web/
      .dependency-cruiser.cjs   PACKAGES_ROOT = "src/packages"
      src/
        main.tsx   composition root: picks the HTTP or fake adapter, mounts providers
        app/       App.tsx (fills the shell's slots), routes.ts (#chat #visualize #schedules #memory)
        packages/  one folder per package: entry points at the root, lib/, tests/
      e2e/         Playwright: five themes x four widths, main flows
```

## Packages

| Package | Tier | Entry points | Hides |
| --- | --- | --- | --- |
| `api` | Foundation | `createHttpClient`, `createFakeClient`, `ApiProvider`, `useJuneClient` | fetch, Zod parsing, SSE, reconnect, error mapping |
| `theme` | Foundation | `ThemeProvider`, `useTheme`, `THEMES` | storing the choice, `data-theme`, Modest Dark fallback |
| `ui` | Foundation | Button, IconButton, Menu, Popover, Dot, Kbd, Toggle, Tabs, Toast, icons | Radix, focus and ARIA, class recipes |
| `shortcuts` | Foundation | `useShortcut`, `ShortcutSheet` | Cmd vs Ctrl, typing in inputs, conflicts |
| `shell` | Frame | `AppShell`, `usePanels` | title bar, tab strip, sidebars, status bar, 1100/820/600 px rules |
| `settings` | Feature | `SettingsMenu`, `ModelChip` | gear popover, themes, model picker, reset |
| `threads` | Feature | `ThreadTabs`, `RoutesList`, `useActiveThread` | thread queries, create/close/rename, dots |
| `chat` | Feature | `ChatView`, `useChatStatus` (`status.ts`) | virtual list, rows, composer, streaming, asks |
| `schedules` | Feature | `SchedulesView`, `useNextRun`, `useJobHealth` (`status.ts`) | cron, form, pause/resume, run log |
| `memory` | Feature | `MemoryView`, `MemoryPeek` (`peek.ts`) | search, filter, forget with undo, secret check |
| `visualize` | Feature | `VisualizeView` | trace query, diagram layout, waterfall, inspector |
| `field-report` | Feature | `FieldReport` | threat bars, legs, jobs list |

Server state lives in TanStack Query, keyed inside `api`. UI state that one package needs lives in a Zustand store in its `lib/`. No store is shared across packages. No package re-exports another's subtree, and there are no barrels.

## Boundary rules

1. Outside code imports only a package's root files, never its subfolders.
2. Another package reaches in only through those root files. A package's own files import each other freely.
3. Tests import entry points only, including their own package's.
4. Only tests may import a `tests/` folder.
5. No dependency cycles.

Layering:

- Foundation packages import no other web package.
- `shell` imports only foundation packages. It takes feature views as slots.
- A feature imports foundation packages, plus only: `chat` and `visualize` to `threads`, and `field-report` to `schedules/status.ts`.

## Open questions

- Should the packages root be `apps/web/src/packages` (this plan) or one repo-wide `packages/`?
- Should the fake adapter ship in dev builds as a demo mode, or only in tests?
- Should approvals become their own package if a second surface needs to answer asks?
