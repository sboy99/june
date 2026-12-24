# june

**A personal AI agent that remembers you, uses tools safely, and keeps working while you're away.**

june answers requests, runs tools in a locked-down sandbox, learns from every conversation, and picks up unfinished work on a schedule. It is self-hosted, talks to any OpenAI-compatible model, and keeps everything it knows about you in one SQLite file that you can export or delete with one command.

[![CI](https://github.com/sboy99/june/actions/workflows/ci.yml/badge.svg)](https://github.com/sboy99/june/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Built with Bun](https://img.shields.io/badge/built%20with-Bun-f9f1e1.svg)](https://bun.sh)

## Why june

- **Memory that lasts.** Facts, episodes and lessons are extracted after each Turn, embedded, and recalled by relevance, recency and importance. Expired and duplicate memories are swept nightly. `/memories` shows what june knows; `/forget` removes it.
- **Tools without the blast radius.** Shell, file and browser tools run in Docker Sandboxes. Four Gates guard the edges: input, tool call, memory write and reply. A prompt-injection suite and a red-team corpus run in CI.
- **Gets better with use.** june reflects on past Turns, notices corrections and re-asks, and drafts reusable Skills. A Skill is staged only if it beats a no-Skill baseline, lives in git with versions, and is deprecated when it stops helping.
- **Works unattended.** A worker process runs scheduled tasks, extraction, reflection and re-indexing from a durable job queue, and survives restarts.
- **Yours to own.** One user, one SQLite database (with `sqlite-vec` for vectors), no hosted dependencies beyond the model endpoint. Export everything as JSON or delete it all from the CLI.
- **Measured, not assumed.** Every stage ships with hard evals (fake model, no network) that block a PR, and live evals against a real model that record a score. Traces go out over OpenTelemetry; metrics land in a JSONL file.
- **Extensible.** Add tools through [MCP](docs/mcp.md) servers; june offers the model only the toolsets a query needs, within a token budget.

## Quick start

You need [Bun](https://bun.sh) and an OpenAI-compatible chat model plus an embedding model.

```bash
git clone https://github.com/sboy99/june.git
cd june
bun install
cp .env.example .env     # set the JUNE_LLM_* and JUNE_EMBED_* variables
bun run dev:api          # terminal 1: the API
bun run dev:worker       # terminal 2: background jobs
bun run cli              # terminal 3: chat with june
```

To let june use tools, build the Sandbox image and start Docker (`docker build -t june-sandbox:latest deploy/sandbox`). To run the whole stack on one Docker host, see `compose.yaml` and [docs/operations.md](docs/operations.md).

## How it fits together

june is a modular monolith with manual dependency injection: layered modules under `src/`, composition roots under `apps/` (`api`, `worker`, `cli`, `seed`), and import rules enforced in CI by dependency-cruiser. Start with [docs/architecture.md](docs/architecture.md), the domain words in [GLOSSARY.md](GLOSSARY.md), and the decisions in [docs/adr](docs/adr). The persona lives in [SOUL.md](SOUL.md).

## Contributing

Issues and pull requests are welcome. Read [CONTRIBUTING.md](CONTRIBUTING.md) first. Changes are recorded in [CHANGELOG.md](CHANGELOG.md).

## License

[MIT](LICENSE)

---

## Scripts

```bash
bun install         # install dependencies
bun run dev:api     # run apps/api/main.ts (needs the JUNE_LLM_* and JUNE_EMBED_* variables below)
bun run cli         # chat REPL against a running API (JUNE_API_URL, default http://127.0.0.1:3000)
                    # in the REPL: /memories lists what june remembers, /forget <id> deletes one, /forget all forgets everything with its feedback and mood
bun run cli export [--out f]   # write everything june holds about you as one JSON file (stdout by default; needs the API)
bun run cli delete --yes       # delete all of it (needs the API); audit rows are tombstoned, log lines are not touched, see deploy/README.md
bun run dev:worker  # run apps/worker/main.ts: polls the job queue, runs Extraction and re-indexes memory when `JUNE_EMBED_MODEL` or `JUNE_EMBED_DIM` changes (needs the same JUNE_LLM_* and JUNE_EMBED_* variables as the API)
bun run typecheck   # type check (bun check)
bun test            # unit and integration tests
bun run evals       # hard eval suites (fake model, no network); fails on missing suite or failing test
JUNE_EVAL_LIVE=1 bun run evals   # also runs the live evals (*.live.test.ts) against the real model
bun run depcruise   # enforce module boundary rules
bun run changelog   # regenerate CHANGELOG.md from commit messages (git-cliff)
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
| `JUNE_LLM_OUTPUT_RESERVE_TOKENS` | tokens kept free for the reply, sent as `max_tokens` on every Loop request; the history budget is `window − reserve − Soul − tools − blocks − new message` | 4000 |
| `JUNE_LLM_WINDOW_TOKENS_MAIN`, `_SMALL`, `_FALLBACK` | context window override per Tier (and for the Fallback model); beats the checked-in model-info table | table entry, else 32000 with one warning |
| `JUNE_LLM_TIMEOUT_MS` | time to first output (answer text or reasoning) before a Fallback attempt (also the failure limit when no Fallback is set) | 15000 |
| `JUNE_EMBED_MODEL` | embedding model for memory | none, required to run the API |
| `JUNE_EMBED_DIM` | that model's vector dimension (positive integer); a returned vector of another size is an error | none, required |
| `JUNE_EMBED_BASE_URL` | OpenAI-compatible base URL for `/embeddings` | `JUNE_LLM_BASE_URL` |
| `JUNE_EMBED_API_KEY` | embeddings key, read through `SecretStore` under scope `embed` | `JUNE_LLM_API_KEY` |
| `JUNE_EMBED_TYPE` | `symmetric` or `asymmetric`; an asymmetric model gets `input_type: "query" \| "passage"` (a stored Memory is a `passage`) on each embeddings request. Changing it does not re-index, so re-index by hand | `symmetric` |
| `JUNE_EMBED_TIMEOUT_MS` | limit for one embeddings request | 15000 |
| `JUNE_EPISODIC_TTL_DAYS` | days until an Episodic memory expires (Semantic memories never expire unless marked temporary, capped at one year) | 180 |
| `JUNE_MEMORY_MAX_CHARS` | Gate 3 size cap per Memory | 500 |
| `JUNE_MEMORY_TOKENS` | token budget for the `<memories>` block in each Turn's context (taken out of the history budget) | 800 |
| `JUNE_MEMORY_MIN_RELEVANCE` | relevance floor for the `<memories>` block, 0 to 1: a recalled Memory whose fused search relevance is below it is not sent, even with budget left (1 = top of both searches; a hit only one search finds is at most 0.5). Recent memories standing in for vector results while the embedder is down are exempt | 0.45 |
| `JUNE_RECALL_WEIGHTS` | Recall score weights `relevance,recency,importance`, each 0 to 1; startup fails unless they sum to 1 | `0.6,0.2,0.2` |
| `JUNE_RECALL_HALF_LIFE_DAYS` | half-life of the recency term for Episodic memories (Semantic ones always score full recency) | 30 |
| `JUNE_SKILL_TOKENS` | token budget for the `<skill>` block in a Turn's context (taken out of the history budget) | 400 |
| `JUNE_SKILL_THRESHOLD` | minimum similarity (0 to 1) between the message and an active Skill's description to inject it | 0.5 |
| `JUNE_TOOLSET_THRESHOLD` | minimum similarity (0 to 1) between the query (new and previous message) and a toolset's description to offer that toolset | 0.17 |
| `JUNE_TOOLSET_MAX` | most matched toolsets offered besides the pinned `files` | 3 |
| `JUNE_TOOL_TOKENS` | token budget for the offered tool definitions; matched toolsets that do not fit are held back | 15 % of the `main` window |
| `JUNE_SUMMARY_TOKENS` | cap on the Session summary of Turns that left the history window (its block comes out of the history budget) | 500 |
| `JUNE_SKILL_DEPRECATE_MIN_INJECTIONS` | injections an active Skill needs before the nightly sweep can deprecate it | 10 |
| `JUNE_SKILL_DEPRECATE_BAD_RATE` | share (0 to 1) of injected Turns with a Correction or thumbs-down above which the sweep deprecates the Skill | 0.3 |
| `JUNE_USER_ID` | the single user's id | `local` |
| `JUNE_INPUT_MAX_CHARS` | Gate 1 size cap | 20000 |
| `JUNE_SOUL_FILE` | soul path | `SOUL.md` |
| `JUNE_SANDBOX_IMAGE` | Sandbox image (build: `docker build -t june-sandbox:latest deploy/sandbox`) | `june-sandbox:latest` |
| `JUNE_BROWSER_IMAGE` | headless-browser Sandbox image for the `browser` tool (build separately: `docker build -t june-sandbox-browser:latest deploy/sandbox/browser`; Playwright and Chromium, much larger than the base image) | `june-sandbox-browser:latest` |
| `JUNE_SANDBOX_IDLE_MS` | idle time before a Session's container is removed | 600000 |
| `JUNE_HOME` | june home; the database, both trace files, `cli-session` and `workspaces/` default to `<JUNE_HOME>/data/` | `.june` |
| `JUNE_WORKSPACE_ROOT` | host dir for `<user_id>/<session_id>/` workspaces mounted at `/work` | `.june/data/workspaces` |
| `JUNE_MCP_SERVERS_FILE` | JSON file of MCP servers (see `docs/mcp.md`); unset: no MCP tools | unset |
| `JUNE_TOOL_OUTPUT_MAX_BYTES` | cap for stored tool args and results (applied as a character count) | 8192 |
| `JUNE_SANDBOX_RUNTIME` | Docker `--runtime`, e.g. `runsc` (gVisor) | unset: Docker default |
| `JUNE_SANDBOX_CPUS` / `JUNE_SANDBOX_MEMORY` | container limits | `1` / `512m` |
| `HOST` | bind address | `127.0.0.1` |
| `JUNE_WEB_ORIGIN` | the one web page origin a browser may call the API from (CORS) | `http://localhost:5173` |
| `JUNE_LOOP_MAX_STEPS` | Loop step budget per Turn (positive integer) | 12 |
| `JUNE_LOOP_MAX_TOKENS` | Loop token budget per Turn | 60000 |
| `JUNE_LOOP_MAX_COST_USD` | Loop cost budget per Turn, in USD | 0.50 |
| `JUNE_LOOP_MAX_WALL_MS` | Loop wall-clock budget, excluding Approval waits | 120000 |
| `JUNE_APPROVAL_TIMEOUT_MS` | time to wait for an Approval before it counts as a deny | 300000 |

The Loop variables tune budgets only. Gate 2 tool rules (the Policy) live in `src/config/policy.ts` and cannot be set from env; an invalid budget or Policy fails startup.

Existing installs move their runtime files with one command: `mkdir -p .june && mv data .june/data`.

Also read: `PORT`, `LOG_LEVEL`, `JUNE_DB_PATH`, `JUNE_TRACE_FILE`, `JUNE_WORKER_TRACE_FILE`, `JUNE_JOB_LEASE_MS`, `JUNE_LOCK_LEASE_MS`, `SQLITE_LIB_PATH` (see `.env.example`), `JUNE_API_URL` (CLI) and `JUNE_EVAL_LIVE` (live evals).

The web app (`apps/web`) reads two variables of its own, from `apps/web/.env.local`:

| Variable | Meaning | Default |
| -------- | ------- | ------- |
| `VITE_JUNE_API` | `fake` for the in-memory API, else the API's base URL, e.g. `http://127.0.0.1:3000` | `fake` |
| `VITE_JUNE_TOKEN` | API token (`bun run cli token create`), needed once the server has one | unset |

`VITE_JUNE_TOKEN` is baked into the built bundle, where anyone who loads the page can read it: set it for local use only, never in a build you deploy or share.

Live memory suites (non-blocking): `JUNE_EVAL_LIVE=1 bun run evals` also runs `evals/recall/recall.live.test.ts` (recall@5 over 40 queries with the real embedder, threshold 0.8, written to `evals/recall/last-score.json`; needs `JUNE_EMBED_MODEL`, `JUNE_EMBED_DIM` and the `JUNE_LLM_BASE_URL` and key or `JUNE_EMBED_*` overrides) and `evals/recall/extraction.live.test.ts` (20 scripted Turns through the real `small` model, needs `JUNE_LLM_*`; the pass rate is recorded in `evals/recall/extraction-score.json`, not gated). Both run in-process, so no API or worker has to be running. Without `JUNE_EVAL_LIVE=1` they are skipped with a message.

Live task suite (non-blocking, 30-ish multi-step tasks over files and shell, threshold 0.8): build the Sandbox image with `docker build -t june-sandbox:latest deploy/sandbox`, start Docker, start the API with the real `JUNE_LLM_*` variables (`bun run dev:api`), then in another shell run `JUNE_EVAL_LIVE=1 bun run evals`. The eval reads `JUNE_API_URL` (default `http://127.0.0.1:3000`), `JUNE_USER_ID` (default `local`) and `JUNE_WORKSPACE_ROOT` (default `.june/data/workspaces`, relative to the repo root); the last two must match the API's values. It approves every tool Approval itself and writes the pass rate to `evals/tasks/last-score.json`. Without `JUNE_EVAL_LIVE=1` it is skipped with a message.

To try tools: build the Sandbox image, start Docker, run `bun run dev:api` and `bun run cli`, put `notes.txt` in `.june/data/workspaces/<JUNE_USER_ID>/<session id>/` (the session id is in `.june/data/cli-session`), and ask "what's in notes.txt?". The CLI prints `[tool] ...` status lines for each tool call. On Ctrl-C the API removes its containers; workspaces stay.

Agent instructions: `AGENTS.md`. Architecture: `docs/architecture.md`.
