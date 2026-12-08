# june

## Scripts

```bash
bun install         # install dependencies
bun run dev:api     # run apps/api/main.ts (needs the JUNE_LLM_* variables below)
bun run cli         # chat REPL against a running API (JUNE_API_URL, default http://127.0.0.1:3000)
bun run dev:worker  # run apps/worker/main.ts
bun run typecheck   # type check (bun check)
bun test            # unit and integration tests
bun run evals       # hard eval suites (fake model, no network); fails on missing suite or failing test
JUNE_EVAL_LIVE=1 bun run evals   # also runs the live evals (*.live.test.ts) against the real model
bun run depcruise   # enforce module boundary rules
```

CI runs `bun check`, `bun test`, `bun evals/run.ts` and `bun run depcruise`.

## Environment variables

Copy `.env.example` to `.env`. Bun loads it automatically. Values are never echoed.

| Variable | Meaning | Default |
| -------- | ------- | ------- |
| `JUNE_LLM_BASE_URL` | OpenAI-compatible base URL, e.g. `https://api.openai.com/v1` | none, required to run the API |
| `JUNE_LLM_API_KEY` | API key, read through `SecretStore` under scope `model` | none, required |
| `JUNE_LLM_MODEL_MAIN` | model name for the `main` Tier | none, required |
| `JUNE_LLM_MODEL_SMALL` | model name for the `small` Tier | main model |
| `JUNE_LLM_MODEL_FALLBACK` | Fallback model name, same endpoint | unset: no fallback |
| `JUNE_LLM_TIMEOUT_MS` | time to first chunk before a Fallback attempt (also the failure limit when no Fallback is set) | 15000 |
| `JUNE_USER_ID` | the single user's id | `local` |
| `JUNE_HISTORY_TOKENS` | History window budget | 8000 |
| `JUNE_INPUT_MAX_CHARS` | Gate 1 size cap | 20000 |
| `JUNE_PERSONA_FILE` | persona path | `persona.md` |
| `JUNE_SANDBOX_IMAGE` | Sandbox image (build: `docker build -t june-sandbox:latest deploy/sandbox`) | `june-sandbox:latest` |
| `JUNE_SANDBOX_IDLE_MS` | idle time before a Session's container is removed | 600000 |
| `JUNE_WORKSPACE_ROOT` | host dir for `<user_id>/<session_id>/` workspaces mounted at `/work` | `data/workspaces` |
| `JUNE_MCP_SERVERS_FILE` | JSON file of MCP servers (see `docs/mcp.md`); unset: no MCP tools | unset |
| `JUNE_TOOL_OUTPUT_MAX_BYTES` | cap for stored tool args and results (applied as a character count) | 8192 |
| `JUNE_SANDBOX_RUNTIME` | Docker `--runtime`, e.g. `runsc` (gVisor) | unset: Docker default |
| `JUNE_SANDBOX_CPUS` / `JUNE_SANDBOX_MEMORY` | container limits | `1` / `512m` |
| `HOST` | bind address | `127.0.0.1` |
| `JUNE_LOOP_MAX_STEPS` | Loop step budget per Turn (positive integer) | 12 |
| `JUNE_LOOP_MAX_TOKENS` | Loop token budget per Turn | 60000 |
| `JUNE_LOOP_MAX_COST_USD` | Loop cost budget per Turn, in USD | 0.50 |
| `JUNE_LOOP_MAX_WALL_MS` | Loop wall-clock budget, excluding Approval waits | 120000 |
| `JUNE_APPROVAL_TIMEOUT_MS` | time to wait for an Approval before it counts as a deny | 300000 |

The Loop variables tune budgets only. Gate 2 tool rules (the Policy) live in `src/config/policy.ts` and cannot be set from env; an invalid budget or Policy fails startup.

Also read: `PORT`, `LOG_LEVEL`, `JUNE_DB_PATH`, `JUNE_TRACE_FILE`, `JUNE_WORKER_TRACE_FILE`, `JUNE_JOB_LEASE_MS`, `JUNE_LOCK_LEASE_MS`, `SQLITE_LIB_PATH` (see `.env.example`), `JUNE_API_URL` (CLI) and `JUNE_EVAL_LIVE` (live evals).

To try tools: build the Sandbox image, start Docker, run `bun run dev:api` and `bun run cli`, put `notes.txt` in `data/workspaces/<JUNE_USER_ID>/<session id>/` (the session id is in `data/cli-session`), and ask "what's in notes.txt?". The CLI prints `[tool] ...` status lines for each tool call. On Ctrl-C the API removes its containers; workspaces stay.

Agent instructions: `AGENTS.md`. Architecture: `docs/architecture.md`.
