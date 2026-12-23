# June web app: stages and specs

Eleven stages build the web app from an empty `apps/web` to the full Chat, Schedules, Memory and Visualize app. Each stage has one spec in this folder, written in the `to-spec` template. Each spec is also a GitHub issue with its tickets as sub-issues (see the table below). To work on a stage, run `/implement-spec` on its issue.

Structure and rules: [build plan](./web-build-plan.md). Look, voice and tokens: [design system](../design-system/README.md). Working reference: the [June prototype](../design-system/prototype/june-prototype.html) (open it in a browser).

## GitHub issues

Parent spec: #253

| Stage | Spec issue |
|---|---|
| web-00 | #254 |
| web-01 | #255 |
| web-02 | #256 |
| web-03 | #257 |
| web-04 | #258 |
| web-05 | #259 |
| web-06 | #260 |
| web-07 | #261 |
| web-08 | #262 |
| web-09 | #263 |
| web-10 | #264 |

## Words the specs use

The specs use UI words. In server code use the [GLOSSARY](../../GLOSSARY.md) words: a thread is a **Session**, an ask is an **Approval**, a job run is a **Run** of a **Schedule**.

## What the server does not have yet

The specs name agent stages S1 to S4 as needs. Those stages are built, but their HTTP routes do not cover everything the web app asks for: listing Sessions and their messages, event ids and resume, a live event channel, restoring a forgotten Memory, creating or running a Schedule, and trace steps. Each gap has its own server ticket. Gaps that need a design decision are labelled `needs-info`.

None of these stages changes the agent stages S0, S1 or S1b. Backend work a stage needs is named in its spec and added as a later stage on the server side.

## Order

| # | Spec | Builds | Blocked by (web) | Needs (agent stage) |
|---|---|---|---|---|
| 0 | `web-00-scaffold-and-boundaries.md` | `apps/web`, tooling, dependency-cruiser rules, agent docs | none | none |
| 1 | `web-01-contracts-and-tokens.md` | `packages/contracts`, `packages/tokens` | 0 | S1 (to adopt contracts in the API) |
| 2 | `web-02-foundation-ui.md` | `theme`, `ui`, `shortcuts` | 1 | none |
| 3 | `web-03-api-client.md` | `api` with the fake adapter, then HTTP for threads and messages | 1 | S1 for HTTP |
| 4 | `web-04-shell-and-settings.md` | `shell`, `settings`, `App.tsx`, hash routes | 2 | none |
| 5 | `web-05-read-chat.md` | `threads`, `chat` read-only | 3, 4 | S1 |
| 6 | `web-06-send-and-stream.md` | composer, SSE streaming, stop, tool rows | 5 | S1, S2 |
| 7 | `web-07-asks-and-alerts.md` | ASK, WARN, ERROR rows, status counts | 6 | S2, S4 |
| 8 | `web-08-memory.md` | `memory` view and sidebar peek | 5 | S3 |
| 9 | `web-09-schedules-and-field-report.md` | `schedules`, `field-report` | 5 | S4 |
| 10 | `web-10-visualize.md` | `visualize` and the `trace_steps` read model | 6 | S2, S3 |

Stages 2 and 3 can run in parallel. So can 8 and 9, once 5 is merged. Stage 7 and stages 8 to 10 don't block each other.

## Agent docs to update

The repo keeps one instruction file per level. Use `AGENTS.md` and keep `CLAUDE.md` as a one-line pointer to it (`See AGENTS.md.`), so both tools read the same rules. If the repo already has only a `CLAUDE.md`, put the text there instead.

| Stage | File | Change |
|---|---|---|
| 0 | root `AGENTS.md` | Add a "Web app" section: where it lives, `bun run check` from `apps/web`, and one line saying `apps/web/src/packages` are deep modules (link to its README). |
| 0 | `apps/web/AGENTS.md` (new) | The web rules: import packages only through root entry points, never a barrel; no hex or raw px in components (tokens only); tests go through entry points on the fake adapter; Modest Dark is the default theme; copy follows the voice section of the design system README. |
| 0 | `apps/web/src/packages/README.md` (new) | Written by setup-ts-deep-modules: package shape, the five rules, the three layering rules, how to run `lint:boundaries`. |
| 0 | `apps/web/CLAUDE.md` (new) | One line: `See AGENTS.md.` |
| 1 | root `AGENTS.md` | Add: request and response shapes live in `packages/contracts`; change a schema there first, then both apps. Tokens come from the design system's `tokens.json` through `packages/tokens`; never edit `theme.css` by hand. |
| 3 | `apps/web/AGENTS.md` | Add: only the `api` package talks to the network; new endpoints get a fake implementation in the same change. |
| 4 | `apps/web/AGENTS.md` | Add the package map (one line per package and its entry points) and the layering rules, so an agent knows where new code goes. |
| 6 | `apps/web/AGENTS.md` | Add: streaming updates batch to one render per animation frame; never set state per token. |
| 10 | root `AGENTS.md` | Add: `trace_steps` is a read model over traces; it is never written from the web app. |

Each spec repeats its own row under Further Notes, so a ticket can carry it.
