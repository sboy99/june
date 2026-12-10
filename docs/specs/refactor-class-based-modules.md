# Refactor spec: Class-based, one-concern-per-file modules

Not a Stage. A follow-up to the `apps/api/sessions/turns/` refactor, settled in a design interview.
Vocabulary follows [GLOSSARY.md](../../GLOSSARY.md).

## Goal

Apply the shape `sessions/turn.ts` was given to every other place in the codebase that has the same problems, so the code reads the same everywhere:

- Stateful or collaborator-heavy logic lives in classes that take their collaborators as constructor parameters.
- One concern per file, grouped in a folder named for the feature, with an `index.ts` as the only import path.
- Methods that are part of a class's interface are marked `public` (see "Coding standards" in `AGENTS.md`).

## Non-goals

- No change in behavior. Every item is a pure refactor; existing tests must pass unchanged (imports aside).
- No change to public routes, SSE events, job payloads, schemas or Ports.
- No abstraction beyond what SOLID requires (see "Design rules"). No base classes, plugin systems or generic frameworks "for later".
- Files that are already focused or pure are left alone (for example `next-fire.ts`, `policy.ts`, `recall-ranker.ts`, `history-window.ts`).

## Design rules (SOLID, and no further)

Every class and file split must be justifiable under these five, and under nothing fancier.

| Principle | What it means here |
| --------- | ------------------ |
| **S**ingle responsibility | A class has one reason to change. If a class needs "and" to describe it, split it. |
| **O**pen/closed | New behavior goes in through a new implementation of an existing interface or a new class, not an edit to a growing `switch`. Apply only where a second variant already exists or is in an open issue. |
| **L**iskov substitution | A class that implements a core Port is usable wherever that Port is expected, with no extra preconditions and no narrower results. |
| **I**nterface segregation | A class depends on the narrowest interface it uses (`Pick<...>` or a small Port), never on a whole deps bag it half-uses. |
| **D**ependency inversion | Collaborators come in through the constructor or a factory as interfaces. No `new` of a collaborator (store, tracer, queue, bus, client) outside `apps/*/main.ts` and factories (`AGENTS.md`, Review). |

Rules for choosing class vs. function (same as `turns/`):

- **Class:** it holds state, or three or more functions thread the same deps or client as a first parameter.
- **Stays a function:** pure stateless helpers, error mappers, factories, entry points (like `startTurn`), and Hono route factories (like `sessionRoutes(deps)`).
- **Composition roots** (`main.ts`) are split by file but stay plain functions. They are wiring, with no state to hold.

## Group A: function modules threading `deps` become classes

Each file gets one class per concern, constructed in the app's `main.ts` or factory, with `public` methods that replace the exported functions. Callers (handlers, job registration) change from `fn(deps, ...)` to `service.method(...)`.

| File | Lines | Becomes |
| ---- | ----- | ------- |
| `apps/api/skills/service.ts` | 166 | `SkillsService` |
| `apps/api/memories/service.ts` | 106 | `MemoriesService` |
| `apps/api/schedules/service.ts` | 79 | `SchedulesService` |
| `apps/api/sessions/service.ts` | 60 | `SessionsService` (`createSession`, `sendMessage`) |
| `apps/api/runs/service.ts` | 44 | `RunsService` |
| `apps/api/echo/service.ts` | 46 | `EchoService` |
| `apps/api/affect/service.ts` | 36 | `AffectService` |
| `apps/api/feedback/service.ts`, `approvals/service.ts`, `user/service.ts` | 17 to 29 | Convert only if they hold two or more functions on the same deps; otherwise leave as they are. Decide during the issue. |
| `apps/worker/skills.ts` | 136 | Skill job handlers as classes, one per job kind |
| `apps/worker/runs.ts` | 173 | Run handling as a class (`RunJobHandler` wiring only; see Group B for the handler itself) |
| `apps/worker/skill-jobs.ts`, `reflection.ts`, `lifecycle.ts`, `extraction.ts`, `feedback.ts`, `session-summary.ts`, `reindex.ts` | 37 to 99 | One handler class per file where the file has two or more functions on the same deps; leave single-function files |
| `apps/cli/client.ts` | 324 | `ApiClient` class (19 functions today, all taking the same base URL and token), plus `ApiError` and `ApiUnreachable` in their own file |
| `apps/cli/repl.ts` | 286 | `Repl` class; input parsing and rendering in their own files |
| `apps/cli/{memories,schedules,skills,user-data,token,sse}.ts` | 30 to 65 | Commands as small classes over `ApiClient`, where they thread the client |

## Group B: oversized classes split by concern

Each becomes a folder with one file per concern, in the style of `turns/`. The original class stays as the thin coordinator; extracted classes take the collaborators they use.

| File | Lines | Split |
| ---- | ----- | ----- |
| `src/loop/loop-runner.ts` | 705 | A `loop/` folder: the coordinator `LoopRunner`, step execution, tool-call execution and approvals, budget tracking, tool offer and matching, usage estimation, and the 14 private types in a `types.ts`. |
| `src/scheduler/run-job-handler.ts` | 415 | Payload parsing, outcome and conclusion building (`conclusionOf`, `alertSummary`), reply storing, and the handler as coordinator. |
| `src/context/context-builder.ts` | 408 | One class per layout section where it is a separate concern (history window, Skill block, Memories block, tool step), with the builder composing them. `context-builder-order.test.ts` must pass unchanged. |
| `src/reflection/reflector.ts` | 375 | Reflection input gathering, model calling and parsing, and Memory writing as separate classes. |
| `src/skills/skill-stager.ts` | 314 | Staging steps as separate classes, with the stager as coordinator. |
| `src/memory/memory-writer.ts` | 280 | Split only if the review finds two or more concerns; otherwise leave. |

## Group C: composition roots split by file

No classes. Move wiring out of the entry file, one file per subsystem.

| File | Lines | Split |
| ---- | ----- | ----- |
| `apps/worker/main.ts` | 633 | One file per `*FromEnv` builder (feedback, session summary, reflection, extraction, runs, skill staging), `buildHandlers`, `buildSweeps` and `pollLoop`. `main.ts` only starts the worker. |
| `apps/api/main.ts` | 314 | Wiring split by subsystem; `main.ts` keeps validation, lifecycle and serving. |
| `evals/support/eval-app.ts` | 354 | Split by what it builds. |

## Group D: shared duplicates

| Item | Where | Fix |
| ---- | ----- | --- |
| `mergeRedactions` | `src/scheduler/run-job-handler.ts` and `ReplyDraft.mergedRedactions` in `apps/api/sessions/turns/reply-draft.ts` | One shared function in core, used by both. |

Other duplicates found while working an issue are added to this group, not fixed inline.

## Method for each issue

1. Read the file and its callers. List its concerns.
2. Write or confirm tests first. Where the file has none, add small unit tests for the new classes (as done for `ReplyDraft` and `ToolQueryBuilder`).
3. Move code into the new files without changing it, then convert to classes.
4. Update importers, then `docs/architecture.md`, which must describe the new folder.
5. `bun check`, `bun fmt`, then `bun test`.

## Issues and PRs

One issue and one PR per row group, never bundled (`AGENTS.md`, Pull requests). Suggested order, smallest and safest first:

1. Group D: shared `mergeRedactions`.
2. Group A, `apps/api/*/service.ts`, one PR per service folder (related small ones, up to 3, may share a PR).
3. Group A, `apps/worker/*` handlers.
4. Group A, `apps/cli/*`.
5. Group C, `apps/worker/main.ts`, then `apps/api/main.ts`, then `evals/support/eval-app.ts`.
6. Group B, one PR per class: `run-job-handler`, `reflector`, `skill-stager`, `context-builder`, `loop-runner` (last, it is the largest and most depended on).

## Open items

- `memory-writer.ts`, and the three smallest api services (`feedback`, `approvals`, `user`), are conditional. Each issue decides whether it qualifies, using the rules above.
- Line counts are from the scan on 2026-12-10 and will drift.
