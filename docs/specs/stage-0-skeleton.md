# Stage 0 spec: Skeleton and seams

Source: "Agent Build Stages" design doc, stage S0. Effort estimate: about 1 week, one engineer.
Vocabulary follows [GLOSSARY.md](../../GLOSSARY.md). Decisions: [ADR-0001](../adr/0001-sqlite-single-store.md), [ADR-0002](../adr/0002-modular-monolith-manual-di.md).

## Goal

Lay down the Envelope, the core interfaces and the measuring tools (tracing, audit, evals in CI) before any model call, so every later stage is measured from day one.

## Non-goals

No model call, no tools, no sandbox, no sessions or users tables, no memory tables, no cron, no Gate implementations, no Langfuse service. Interfaces without a wired consumer stay interface-only.

## Deliverables

### D1. Repo layout

- One package, one `package.json`. `apps/api/main.ts`, `apps/worker/main.ts` and `apps/cli/` are plain folders (the CLI stays empty until S1).
- `tsconfig.json` gets a `@june/*` path alias to `src/*`.
- Layer folders created in S0: `src/{core,store,obs,config,jobs,events}`, `evals/`. Others appear in their own stage.
- Remove `src/main.ts` and the `shoot` script; add `dev:api` and `dev:worker` scripts.

### D2. Core (`src/core`)

Imports nothing. Contains:

- `Envelope { userId, sessionId, traceId, principal: "user" | "scheduler" | "subagent" }`.
- Interfaces: `IGuard`, `IModelGateway`, `ITool`, `IToolRuntime`, `IMemoryReader`, `IMemoryWriter`, `IMemoryAdmin`, `IMemoryRepository`, `IEventBus`, `IAuditLog`, plus supporting data types and domain events.
- No stub classes unless a composition root wires them.

### D3. Config and secrets (`src/config`)

- `Config`: Zod-validated from env; fails fast at startup with a message naming the bad variable.
- `SecretStore`: read-only over env; `get(name, toolScope)` refuses unscoped reads. The scope table is empty until S2.

### D4. Store (`src/store`)

- `JuneDb`: `bun:sqlite`, WAL mode, sqlite-vec loaded (`Database.setCustomSQLite()` on macOS), Drizzle migrations.
- Tables: `jobs`, `locks`, `audit_log` (append only, `payload_hash` only, never raw payloads). Columns as in the design doc's data model.
- `SqliteAuditLog implements IAuditLog`. Only `src/store` imports `bun:sqlite` or Drizzle.
- `.june/data/june.db` is gitignored.

### D5. Events and jobs (`src/events`, `src/jobs`)

- `InProcessEventBus implements IEventBus`.
- `JobQueue`: enqueue, claim with lease, complete, fail with attempts and backoff.
- `LeaseLock` over the `locks` table.
- Worker `JobRunner` runs one no-op job end to end. No cron, no real job kinds.

### D6. Observability (`src/obs`)

- `Tracer`: hand-made OpenTelemetry spans (GenAI conventions where relevant). In-memory exporter in tests, local file exporter in dev.
- Langfuse stays out of S0; swapping the exporter later touches only `src/obs`.

### D7. API (`apps/api`)

- Composition root using Bun.serve and Hono.
- `POST /echo`: reads `x-user-id` and `x-session-id` (defaults: user `local`, generated session id), builds an Envelope with `principal: "user"`, emits one trace, writes one `audit_log` row, returns the body.

### D8. Worker (`apps/worker`)

Composition root: `JobRunner`, `InProcessEventBus`, `SqliteAuditLog`, `Tracer`.

### D9. Evals and CI

- `evals/{qa,redteam,tasks,injection,recall,skills}/` each hold one placeholder test.
- `evals/run.ts` exits non-zero if a suite directory has no test file or any test fails.
- GitHub Actions workflow: `bun install --frozen-lockfile`, `bun check`, `bun test`, `evals/run.ts`, dependency-cruiser.
- dependency-cruiser rules: `core` imports nothing; modules import only `@june/core`, never another module's folder; only `src/store` imports `bun:sqlite` or Drizzle.
- The "no `new` of a collaborator outside `apps/*/main.ts` and factories" rule is a review convention, documented in `AGENTS.md`.

### D10. Platform smoke tests (`evals/platform/`)

Each is a minimal real call under Bun; a failure is recorded with a fallback, not a blocker for the rest of S0:

- sqlite-vec: load the extension, create a throwaway in-memory vec table, run one KNN query.
- MCP SDK: connect to an in-process MCP server and list its tools.
- OpenTelemetry: create and export one span.

### D11. Docs

Update `docs/architecture.md` (folder structure) and `README.md` (scripts) in the same change, per `AGENTS.md`. Add the new rule on `new` to `AGENTS.md`.

## Exit criteria (all pass in CI)

1. An echo request through the API produces exactly one trace and one `audit_log` row, with `user_id` and `session_id` set (rule 1).
2. CI fails if an eval suite fails or is missing.
3. Secrets never appear in logs: the scanner plants canary secrets (for example `sk-test-CANARY-…`) in the `SecretStore` and the request body, runs the echo path and a no-op job, and finds none in captured stdout and stderr, OTel spans or `audit_log` rows.
4. `JobQueue` lease tests: a claimed job is not claimed twice; an expired lease is reclaimable; failed jobs retry up to the attempt limit.
5. The three platform smoke tests pass, or each failure is documented with a chosen fallback.
6. dependency-cruiser passes with the three import rules.

## Deferred (and where it lands)

| Item | Stage |
| ---- | ----- |
| Model gateway, sessions, Gates 1 and 4, CLI, SSE | S1 |
| Tools, sandbox, Gate 2, LoopRunner | S2 |
| `memories` and vector tables, Gate 3, extractor | S3 |
| Cron scheduler, real job kinds | S4 |
| Langfuse exporter | when wanted, in `src/obs` |

## Suggested ticket split

1. Repo layout, tsconfig alias, scripts (D1)
2. Core interfaces and Envelope (D2)
3. Config and SecretStore (D3)
4. JuneDb, migrations, audit log (D4)
5. Event bus, JobQueue, LeaseLock, JobRunner (D5, D8)
6. Tracer (D6)
7. API and `/echo` (D7)
8. Eval runner, CI, dependency-cruiser (D9)
9. Smoke tests and secrets canary scanner (D10, exit criterion 3)
10. Docs updates (D11)
