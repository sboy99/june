# June web app

Repo-wide rules are in [`../../AGENTS.md`](../../AGENTS.md); its "Web app" section lists the commands. `bun run check` here is the gate.

## Package map

Under `src/packages/`. A new behaviour goes in the package that owns it; app wiring goes in `src/app/`.

| Package        | Entry points                                                                                         | Owns                                                                                                                                                                                       |
| -------------- | ---------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `api`          | `client`, `describe-cron`, `fake`, `react`, `errors`, `sync`, `deferred`, `key-value`, `live-traces` | Talking to June: `JuneClient`, its HTTP and fake adapters, `ApiProvider`, forgets that can be undone; a cron in words                                                                      |
| `theme`        | `index`, `boot`                                                                                      | The five themes, the chosen one, and setting it before first paint                                                                                                                         |
| `ui`           | `index`, `icons`, `age`                                                                              | Design-system controls: buttons, menus, dialog, tabs, toast, filter pills, load failures; row ages                                                                                         |
| `shortcuts`    | `index`                                                                                              | Key combos: `useShortcut`, `formatShortcut` and the shortcut sheet                                                                                                                         |
| `storage`      | `index`                                                                                              | Saving in the browser without throwing: `createSafeStorage`                                                                                                                                |
| `shell`        | `index`, `panels`                                                                                    | The frame around every view: title bar, sidebars, status bar, slots                                                                                                                        |
| `settings`     | `index`                                                                                              | The gear menu (themes, reset local data) and the model chip                                                                                                                                |
| `threads`      | `index`                                                                                              | Thread tabs, the Routes list, the open thread and close with undo                                                                                                                          |
| `chat`         | `index`, `status`, `log`                                                                             | `ChatView` (rows, paging, composer), `useReattach`, `useChatStatus`, `threadLog`: the rows and notices a thread shows and whether it is asking, and `applyEvent`: a stream event on a Turn |
| `memory`       | `index`, `peek`                                                                                      | `MemoryView`, with forget and teach, and `MemoryPeek` for the left sidebar                                                                                                                 |
| `schedules`    | `index`, `status`                                                                                    | `SchedulesView`: every Schedule with its countdown, pause, run now and delete, the form, the run log; `useNextRun`, `useJobHealth`                                                         |
| `visualize`    | `index`, `selection`                                                                                 | `VisualizeView`: the open thread's traced runs as a diagram, a timeline and a step inspector; `showInVisualize` picks what it shows                                                        |
| `field-report` | `index`                                                                                              | `FieldReport`: the right panel's threat, route legs and job health                                                                                                                         |

`src/app/`: `App` fills the shell's slots, `routes.ts` maps `#chat`, `#visualize`, `#schedules` and `#memory` to views, `view-switch.tsx` links them, and `placeholders.tsx` stands in for features not built yet.

Layering (enforced, table in [`src/packages/README.md`](src/packages/README.md#layering)): `api`, `theme`, `ui`, `shortcuts` and `storage` import no other package; `shell` and every feature package (`settings`, `threads`, `chat`, `memory`, `schedules`, `visualize`, `field-report`) import only those five, `chat` and `visualize` also `threads`, and `field-report` also `schedules/status`. So `shell` never knows a feature, and `app/` is the only place the two meet.

## Rules

- Code goes in deep modules under `src/packages/`; `src/main.tsx` and `src/app/` only wire them together. Read [`src/packages/README.md`](src/packages/README.md) before adding or importing one.
- Import a package only through its entry points (its root files). Relative imports, no path aliases.
- A package imports no local code outside `src/packages/<name>/`, so nothing from `src/app/`.
- No barrels: never re-export a package's subtree through one index.
- Only the `api` package touches the network (`fetch`, SSE). Everything else asks its `JuneClient`, from `useJuneClient`.
- A new endpoint gets its fake implementation in `api` in the same change.
- Streaming updates batch to one render per animation frame: buffer what arrives and apply it in `requestAnimationFrame`. Never set state per token.
- `VITE_JUNE_API` picks the adapter: unset or `fake`, else the API's base URL (`http://127.0.0.1:3000`), with `VITE_JUNE_TOKEN` once the server has a token. Set them in `apps/web/.env.local`. The server allows one origin, `JUNE_WEB_ORIGIN`.
- A dev server on the fake opened with `?seed=long` holds a 2,000-message thread (`src/app/long-seed.ts`).
- `src/packages/api/tests/contract.ts` runs against the fake and against a real API on the offline model, which the test starts with `bun`. A change to threads or messages keeps both passing.
- Style with design tokens only, never a hex value or a raw px value.
- Test through entry points, on the fake `api` adapter. No test reaches into `lib/`.
- Screenshot baselines (`e2e/screens.spec.ts`) are Linux only and skip elsewhere. After a visual change, redraw them from the repo root, on a copy so the container's `node_modules` stay out of yours: `docker run --rm --platform linux/amd64 -v "$PWD":/src mcr.microsoft.com/playwright:v1.66.1-noble bash -c 'apt-get update -qq && apt-get install -yqq unzip >/dev/null && curl -fsSL https://bun.sh/install | bash && export PATH="$HOME/.bun/bin:$PATH" && mkdir /work && cd /src && tar --exclude=node_modules --exclude=.git -cf - . | tar -xf - -C /work && cd /work && git init -q && bun install --frozen-lockfile && cd apps/web && bunx playwright test screens --update-snapshots && cp -r e2e/screens.spec.ts-snapshots /src/apps/web/e2e/'`
- Modest Dark (`modest-dark`) is the default theme and the fallback.
- UI copy follows the voice in [`../../docs/design-system/README.md`](../../docs/design-system/README.md#voice).
