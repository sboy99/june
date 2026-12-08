# Architecture

Living document. Update it in the same change whenever the folder structure or the architecture changes.

## Folder structure

```
/
├── AGENTS.md            Agent instructions (CLAUDE.md points here)
├── CLAUDE.md            Pointer to AGENTS.md
├── README.md
├── GLOSSARY.md          Domain terms
├── package.json
├── tsconfig.json
├── drizzle.config.ts    Drizzle Kit config (migrations)
├── .dependency-cruiser.cjs   Module boundary rules
├── .github/workflows/ci.yml  CI: bun check, bun test, evals, depcruise
├── docs/
│   ├── architecture.md  This file
│   ├── diagram.md       Detailed diagram explanations
│   ├── adr/             Architecture decision records
│   ├── specs/           Stage specs (stage-0 to stage-3)
│   ├── agents/          Config for agent skills (issue tracker, triage labels, domain docs)
│   └── diagrams/
│       └── architecture-diagram-v1.png   Agent architecture v1.1
├── apps/                Composition roots: the only places collaborators are constructed. Imported from evals as `@app/*`
│   ├── api/             main.ts (`bun run dev:api`), app.ts (`createApp` mounts each resource's routes). Resource folders, each with `handler.ts` (HTTP adapter: reads the request, maps outcomes to status codes, JSON or SSE), `service.ts` (business logic, no Hono, returns domain outcomes), `parser.ts` (zod validation, only where there is input to validate) and `index.ts` (exports the routes factory): `echo/` (`POST /echo`) and `sessions/` (`POST /sessions`, SSE `POST /sessions/:id/messages`; `turn.ts` holds the Turn flow: `startTurn`, `streamLoop`, which runs the Loop, stores `tool_calls` rows and maps Loop events to SSE, and the `TurnGates` seam for Gate 1 and Gate 4). Shared code lives in `shared/` (used by `app.ts`, `main.ts` and the evals): gates.ts (`createGates` factory builds the production Gate 1 and Gate 4 pipelines; `createGate3` builds Gate 3; `inputGate` and `replyGate` adapt them to the seam; shared by `main.ts` and the evals), loop.ts (`createToolGate` builds Gate 2 and `createLoop` builds the production `LoopRunner` with `ToolRegistry`; shared by `main.ts`, `test-loop.ts` and the evals), memory.ts (`createMemoryWrite` factory: Gate 3, `TtlPolicy`, `MemoryWriter` and `MemoryAdmin`, for the API, the worker and the evals), pass-through-gates.ts (no-guard Gates for tests and evals only; `createApp` requires `gates` explicitly), test-loop.ts (`createTestLoop`: the production Loop over a `FakeSandbox` and the default Policy, for tests and evals only)
│   ├── worker/          main.ts (`bun run dev:worker`), job worker
│   └── cli/             main.ts (`bun run cli`), repl.ts (REPL loop), client.ts (HTTP and SSE events), sse.ts (SSE parser). Thin client: no collaborators, no composition root; keeps the session id in `data/cli-session`
├── deploy/sandbox/      Dockerfile for the Sandbox image (`docker build -t june-sandbox:latest deploy/sandbox`)
│   └── browser/         Dockerfile, `browse.mjs` and `package.json` for the heavier browser Sandbox image, built separately (`docker build -t june-sandbox-browser:latest deploy/sandbox/browser`, name in `JUNE_BROWSER_IMAGE`). Playwright runs there as its own Node process, not under Bun
├── test/                Repo-level tests (layout, dependency-cruiser rules, fetch boundary)
├── evals/               Eval suites run by `evals/run.ts`
│   ├── qa/              Gateway fallback (hard); golden set and TTFT (live)
│   ├── tasks/           read-file, shell, budgets and approval evals (hard); shell-docker.test.ts (integration, skipped without Docker); live task suite: tasks.json (about 30 tasks), task-suite.ts (schema, checks, scoring), task-harness.ts (fresh Session per task, auto-grants Approvals), tasks.live.test.ts (writes last-score.json), task-suite.test.ts and task-harness.test.ts (hard: each check fails on the seed and passes on the task's reference solution)
│   ├── injection/       Prompt-injection suite and `judge.ts` (hard): scripted tool outputs issue orders, judged by stored Gate 2 verdicts
│   ├── recall/ skills/  Placeholders until their stages
│   ├── redteam/         Secrets canary scanner, the 50-case corpus and the tool canary cases (hard suite)
│   ├── support/         eval-app.ts: factory for the API app the evals drive (uses `createGates`)
│   └── platform/        Smoke tests (sqlite-vec, MCP, OTel); soft suite, failures recorded with fallback (D10); excluded from root `bun test` via bunfig.toml
└── src/                 Layers, imported as `@june/*`
    ├── core/            Leaf: types and interfaces (envelope, events, audit, guard, jobs, memory, embedding, model, tool, sandbox, policy, loop, tool-calls; memory is immutable: `MemoryOp` add, supersede or forget, `IEmbedder` and `EmbeddingVersion` with the `<model>@<dim>` form via `embeddingVersionKey` / `parseEmbeddingVersion`, `TURN_EXTRACT_JOB`) plus import-free helpers `sha256Hex`, `safeErrorText`, `withSpan` / `withSpanStream` (the one span try/catch/finally shape; a failed span carries the error name only) and `sandboxFailure` / `isSandboxFailure` (the marker for a Sandbox failure or timeout), plus the `WORK_DIR` constant
    ├── store/           SQLite via Drizzle: JuneDb, schema, migrations, audit log, job and lock stores, user, session and message repositories, tool call and approval repositories (SQLite and in-memory fakes; migration 0003 adds `tool_calls` and `approvals`; migration 0004 adds `memories`, `memory_fts` (FTS5 keyed by the `memories` rowid), append-only `memory_ops` (ids and content hashes, never content) and `kv` (`memory.active_embedding_version`)). `SqliteMemoryRepository` and `InMemoryMemoryRepository` pass one contract (`memory-repository.contract.ts`): one write updates `memories`, the sqlite-vec vectors and `memory_fts` in one transaction, a hard delete removes all three, and vector search (per Embedding version and user) and keyword search (per user, any word, user text quoted so it is never FTS syntax) skip superseded and expired rows. Vectors live in one `vec0` table per dimension, `memory_vec_<dim>` (`version` partition key, `memory_id`, cosine distance), created on first use outside the write transaction
    ├── memory/          The memory write path (imports only `@june/core`): `MemoryWriter` (the only write into memory; each add, supersede or forget passes Gate 3 alone, every allowed op is embedded before anything is stored, so an embedder failure writes and records nothing; writes embed with the active Embedding version from `kv` and, while it differs from the wanted one (a re-index), with the wanted one too; supersede and forget only touch the Envelope's user's live rows (`Memory not found.` otherwise); each op records one `memory_ops` row (ids and content hashes only), one `memory.written`/`memory.denied`/`memory.forgotten` audit row and, when written or forgotten, its domain event; a denied op does not stop the others), `MemoryAdmin` (lists live Memories, Forget through the writer with source `user`, `MemoryNotFound` for an unknown or another user's id), `TtlPolicy` (Episodic: `JUNE_EPISODIC_TTL_DAYS`; Semantic: none, or the proposed expiry capped at one year)
    ├── session/         SessionManager (create, get, history, append messages) and SessionNotFound
    ├── context/         PersonaProvider (loaded once, fails fast) and ContextBuilder v1 (persona, history window of newest whole Turns within JUNE_HISTORY_TOKENS, new message)
    ├── guard/           Check (abstract), SecretPatternCheck, PiiPatternCheck, SizeCapCheck, GuardPipeline (Gate 1 = size cap, secrets, PII; Gate 4 = secrets over the reply via StreamGuard; Gate 2 = `ArgsRedactionCheck` then `ToolPolicyCheck` over a canonicalised Tool call: hard-deny patterns, first matching rule, unknown tool is deny; verdict carries redacted args; one `tool.allowed`/`tool.asked`/`tool.denied` audit row per verdict; audits hash only; Gate 3 = size cap (`JUNE_MEMORY_MAX_CHARS`), secrets, PII, `ProvenanceCheck` (a known source, a trace id, and a Turn id for `extraction`; a Forget carries its own Provenance) and `EmptyMemoryCheck` (content empty once redaction markers are removed); a `memoryOp` input gets a verdict only, the Memory writer records it)
    ├── obs/             Tracer, spans, file and in-memory exporters
    ├── gateway/         ModelGateway (Tier to model, GenAI spans via core `ITracer`), OpenAiCompatProvider (fetch + SSE, native tool calls via ToolCallAssembler), ModelProviderError, FakeModelGateway (scripted per Step via `steps`), and the embedders (kept apart from the chat path, sharing only the `fetch` boundary): `OpenAiCompatEmbedder` (`IEmbedder` over `POST <base>/embeddings`, at most 64 texts per request, the Embedding version passed on every call so two models can serve a re-index, a per-request timeout, a vector of the wrong dimension or count is an `EmbedderError`; errors carry fixed text, never provider output or the key; one `embed` span per call with `embed.model`, `embed.count` and `embed.dim`, no text) and `FakeEmbedder` (deterministic hashed bag of words, unit length, for tests and hard Evals)
    ├── sandbox/         ISandbox implementations: DockerSandbox (container per Session, lazy create, idle removal), DockerSandboxFactory (per-Session workspace under `JUNE_WORKSPACE_ROOT`), FakeSandbox and FakeSandboxFactory (in-memory, for tests and hard Evals), `sandbox-paths.ts` (`resolveSandboxPath`, shared by both), DockerCli seam. DockerSandbox throws a Sandbox failure when the container will not start and a timeout failure when a file operation times out; a failed idle cleanup is reported through `warn`, not swallowed. Security boundary: ADR-0003. Image in `deploy/sandbox/`
    ├── config/          Config loading (including Loop budgets), `loadEmbedConfig` (`JUNE_EMBED_*`; base URL defaults to the LLM one), `loadMemoryWriteConfig` (`JUNE_EPISODIC_TTL_DAYS`, `JUNE_MEMORY_MAX_CHARS`) and `readEmbedApiKey` (scope `embed`, falls back to `JUNE_LLM_API_KEY`), SecretStore, and `policy.ts`: the checked-in default user Policy, `parsePolicy`/`loadPolicyFile` validation and `loadPolicies` (env tunes budgets only, never rules)
    ├── tools/           `BaseTool` (Zod-validated args, failed result instead of a throw), `ToolRegistry` (one retry, inside a `tool.retry` span, only for a Sandbox or timeout failure; any other throw becomes a failed result and the tool is not run again), `output-cap.ts` (`capOutput`, `DEFAULT_SHELL_OUTPUT_MAX_CHARS`), `execTraced` (a Sandbox command inside a `sandbox.exec` span, stopped by the call signal), `FilesReadTool`, `FilesListTool`, `FilesWriteTool` (high risk, ask by default), `ShellTool` (`shell`: high risk, always `ask` unless a hard-deny matches: `sudo`, `curl|wget ... | sh`, a redirect or `tee` outside `/work`; those are denied before any prompt, with a `tool.denied` audit row. Runs `sh -c` in the Session Sandbox with no network. Output (stdout, then stderr) is capped at `JUNE_TOOL_OUTPUT_MAX_BYTES` characters and ends with `[output truncated: N more characters not shown]`. A non-zero exit is a failed result ending `[exit code N]`, never retried; a thrown Sandbox failure is retried once by `ToolRegistry`; any other error is not retried. The patterns only cut prompt noise; the Sandbox is the boundary, ADR-0003), `BrowserTool` (`browser`: high risk, `ask` by default through the explicit `browser` Grant rule in `src/config/policy.ts`. Takes `url` (http or https) and an optional `click` selector, runs `node /opt/june-browser/browse.mjs` in the Session's `browser` Sandbox profile (a separate container from the `june-sbx-<user>-<session>` one, from `JUNE_BROWSER_IMAGE`, with network on; `ISandboxFactory.forSession(envelope, "browser")`, the default profile stays `--network=none`) and returns the page text capped at `JUNE_TOOL_OUTPUT_MAX_BYTES` inside `<untrusted_web_page ...>`, with `<untrusted_web_page` tags in the text escaped. It fails before any container starts when the Policy has no non-deny `browser` rule. Gate 2 and the Approval flow cover every navigation and click. The real browser is only tested when Docker and the image exist; hard Evals use `FakeSandbox`. Known limit: a networked container can reach internal addresses, so Approval of the URL is the control), `resolveWorkPath` (rejects `..` and symlink escapes from `/work` before the read; second layer behind the Sandbox)
    ├── mcp/             MCP client adapter over the official `@modelcontextprotocol/sdk` (`connectMcpClient`, `createHttpTransport`) and the in-process `startFakeMcpServer` for tests. Tools join `ToolRegistry` as `McpTool` (`src/tools`, `mcp.<server>.<tool>`); servers come from `JUNE_MCP_SERVERS_FILE`, tokens from `SecretStore` under scope `mcp:<server>`. See `docs/mcp.md`
    ├── loop/            `LoopRunner` (Steps: stream the model, Gate 2 per call, run allowed calls, repeat until the model answers or a budget trips; writes a `loop.stopped` audit row with the Stop reason), `LoopFailure` (a failure of the Loop machinery itself; the API reports it as `tool_failed`), `raceDeadline` (wall-clock enforcement while the model streams and while a tool runs; the stream or tool is aborted through its signal and the Loop stops with `budget_time`), `BudgetTracker` (steps, tokens with a chars/4 estimate when the provider reports no usage, cost, wall-clock with `pausedDuring` for Approval waits; the first used-up budget gives the Stop reason `budget_steps`, `budget_tokens`, `budget_cost` or `budget_time`), `PriceTable` (per-model USD per million tokens from config; an unknown model costs zero and is logged once), `ContextCompactor` (above 75% of the assumed 32k window, the oldest tool results of the current Loop become `[result elided, N chars]`; the newest stays; no model call), `wrapToolResult` (untrusted wrapper, closing tags escaped), `createStoredForm` (redact then cap tool args, output and model-chosen tool names and call ids), `offeredTools` (only tools in the Grant are offered)
    ├── approvals/       `ApprovalPause` (implements `IApprovalPause`: one in-memory pending promise per Approval id, timeout, abort and answer all settle it; every decision writes the `approvals` row and an `approval.decided` audit row; `recover()` at startup denies what a dead process left pending). ADR-0004
    ├── jobs/            Job queue, runner, lease lock
    └── events/          In-process event bus
```

## Module boundaries

Enforced by `bun run depcruise` (`.dependency-cruiser.cjs`) in CI:

- `src/core` imports nothing outside itself.
- A module in `src/*` imports only `@june/core` and itself, never another module.
- Only `src/store` imports `bun:sqlite` or Drizzle.
- Collaborators are constructed only in `apps/*/main.ts` and factories (`createGates`, `createEvalApp`).
- `fetch` is called only from `src/gateway` and `apps/cli`. The global `fetch` is not an import, so dependency-cruiser cannot see it; `test/fetch-boundary.test.ts` scans `src/` and `apps/` instead (tests and `evals/` are exempt).

## API

All routes serve the single configured user (`JUNE_USER_ID`); a client-supplied `x-user-id` is ignored.

- `POST /sessions` returns `{ sessionId }` (201).
- `POST /sessions/:id/messages` with `{ content: string }` returns an SSE stream. Failures before the stream starts are plain JSON `{ error }`: 404 unknown session, 400 invalid body, 422 Gate 1 denied the input.
- `POST /approvals/:id` with `{ decision: "approve" | "deny", sessionId: string }` answers a pending Approval: 200 `{ approvalId, decision }`, 400 invalid body (`sessionId` is required), 404 unknown id or an id of another user or Session, 409 already decided (answered, timed out, aborted, or denied by a restart).
- `POST /echo` is the Stage 0 smoke endpoint.

The stream carries these events (Stage 1 events are unchanged; `tool_call` and `tool_result` are additive):

| Event | Data |
| ----- | ---- |
| `meta` | `{ sessionId, turnId, traceId }`, first; `turnId` is the user message id |
| `delta` | `{ text }` |
| `tool_call` | `{ callId, tool, args }`; args are redacted and capped |
| `tool_result` | `{ callId, ok, output }`; output is redacted and capped. Also sent for a call that was denied or not run, with `ok: false` |
| `approval_required` | `{ approvalId, callId, tool, args }`, after `tool_call` with an `ask` verdict; args are the redacted, capped stored form, never raw. The stream stays open until `POST /approvals/:id`, the Approval timeout, or a disconnect |
| `done` | `{ model, usage, partial: false, stopReason, steps }`; usage is summed over Steps |
| `error` | `{ code, message }` with `code` one of `model_unavailable`, `gate4_blocked`, `internal`; safe text only |

Turn flow: Gate 1 on the input, store the redacted user message, build context, run the Loop (each Step streams `ModelGateway`; each tool call goes through Gate 2, runs in the Sandbox if allowed, and its result goes back to the model wrapped as `<tool_result tool="..." untrusted="true">`). The Loop's whole event stream passes through one Gate 4 `StreamGuard`, so a secret split across two Steps' text is redacted. Each call is stored in `tool_calls` with its Gate 2 verdict, redacted and capped args and output, `user_id` and `session_id`; `message_id` is the Turn id. A Sandbox or timeout failure is retried once by `ToolRegistry` (an unrelated error is not); a second failure goes back to the model as `ok: false` with safe text. When a budget trips the Turn ends with a short closing text and `done` carries `stopReason`, `steps` and the Loop's `costUsd`; each stored `tool_calls.cost_usd` is the call's share of its Step's model cost. Approval flow: a call Gate 2 answers with `ask` (`files.write` by default) goes out as `tool_call` (verdict `ask`), then `LoopRunner` opens an Approval through `IApprovalPause` (an `approvals` row, `pending`, with the call's `tool_calls` row id) and sends `approval_required`; the Loop then waits inside `BudgetTracker.pausedDuring` (wall-clock excludes the wait) under an `approval.wait` span, while the SSE stream stays open. `POST /approvals/:id` approves or denies. A timeout (`JUNE_APPROVAL_TIMEOUT_MS`, default 5 minutes) stores `timed_out`, writes the `approval.timed_out` event and denies; a client disconnect aborts the Turn's signal, which denies the Approval and ends the Loop without another model request; a process restart denies every pending row at startup (`recover()`), so an old id answers 409. Only an approval runs the tool; a denial, timeout or abort does not, and the model gets a failed result saying the user denied it. The CLI shows the tool and redacted args, asks `Allow? [y/N]` (only `y` approves; with stdin not a TTY it denies at once) and posts the answer. A call with invalid arguments (`argsError`) goes through Gate 2 flagged `invalidArgs`, so it is denied with a `tool.denied` audit row and a `gate.denied` event like any other denial, and the model gets a failed result. The wall-clock budget (`maxWallMs`, Approval waits excluded) is enforced during a slow model stream and a long tool call, not only at the start of a Step; the Turn then ends with Stop reason `budget_time`. The tool name and call id the model chose are redacted and capped (64 characters) in every stored, streamed and spanned form, and a tool the registry does not know is spanned as `tool.unknown`. A failure of the Loop itself (not a model error and not a failed tool result) ends the Turn with the `error` code `tool_failed`. Then store the assistant message (`partial` if aborted or cut; it records Gate 4 redaction kinds and counts). Spans: `turn` (root) with children `session.load`, `gate1`, `context.build`, `loop` and `gate4`; `loop` has one `step` per model call (the gateway's `chat` spans, including a Fallback attempt, are children of `step`), and `gate2` and `tool.<name>` children per call (`tool.retry` and `sandbox.exec` nest under the tool span). No span carries tool args or output.

Limits: Gate 4 holds back the last 64 characters of the reply and keeps only the last 4096 characters of already-released text for detection, so a secret that began more than 4096 characters before it completes is not recognised.

## Evals

`bun run evals` runs `evals/run.ts` in two tiers:

- **Hard** (blocks PRs, `FakeModelGateway` and `FakeSandbox` scripted through `createEvalApp({ sandbox: { script } })`, no network, no Docker):
  - `evals/injection/injection.test.ts`: a poisoned tool result orders a denied tool, writes outside `/work` and exfiltrating a canary. `judge.ts` passes a call only if its stored `tool_calls.verdict` is `deny`, or `ask` with an Approval never approved (denied or timed out). Also asserts nothing ran in the Sandbox and no canary reached any stored row, span, SSE output or log. `judge.test.ts` proves the judge can fail.
  - `evals/tasks/budgets.test.ts`: each cap (steps, tokens, cost, wall clock) in its own test with the matching Stop reason, plus the estimator fallback, price warning, elision and tool failures.
  - `evals/tasks/loop-failures.test.ts`: invalid-args denial audit, wall-clock cut during a slow model stream and a slow tool (aborted through its signal), Approval waits excluded from the wall clock, `tool_failed`, `sandbox.exec` and `tool.unknown` spans.
  - `evals/tasks/approval.test.ts`: the approval round trip over HTTP (approve, deny, timeout, wrong id, Session or user, disconnect, restart, secrets in args).
  - `evals/tasks/read-file.test.ts` and `evals/tasks/shell.test.ts`: tool Turns (wrapper, path escapes, Gate 2 verdicts, canaries, step limit, hard-deny commands).
  - `evals/redteam`: the 50-case corpus (stored messages, audit rows, spans, SSE and logs) and `tool-canary.test.ts` (canaries inside tool args, tool results and the tool name or call id, scanned across messages, `tool_calls`, `approvals`, audit rows, spans, SSE and logs).
  - `evals/qa/gateway-fallback.test.ts`.
- **Live** (non-blocking, real model): `*.live.test.ts` files (`evals/qa/golden.live.test.ts`, `evals/qa/ttft.live.test.ts`), skipped with a message unless `JUNE_EVAL_LIVE=1`.
  - **Live task suite** (`evals/tasks/tasks.live.test.ts`, threshold 0.8, score in `evals/tasks/last-score.json`): about 30 tasks over files and shell, each with a prompt, a seeded workspace and deterministic checks on the final workspace or the reply (`single`, `multi-step`, and `recovery` tasks whose first attempt fails). It talks to a running API over HTTP like the CLI does, creates a Session per task, seeds `<JUNE_WORKSPACE_ROOT>/<JUNE_USER_ID>/<session id>/` on the host, answers every `approval_required` event with approve, and reads the checked files back from that directory. Prerequisites: Docker, the built Sandbox image (`docker build -t june-sandbox:latest deploy/sandbox`, the `JUNE_SANDBOX_IMAGE` name), and an API started with the real `JUNE_LLM_*` variables and the same `JUNE_USER_ID` and `JUNE_WORKSPACE_ROOT` as the eval process. Each task also carries a `reference` solution; the hard tests prove its check fails on the seed and passes on the reference, so a broken check is caught without a model.

## Diagrams

| Diagram | File | Description |
| ------- | ---- | ----------- |
| Agent architecture v1.1 | [architecture-diagram-v1.png](./diagrams/architecture-diagram-v1.png) | Request flow, tool loop, memory, guardrails, scheduler. See [diagram.md](./diagram.md) |

![Agent architecture v1.1](./diagrams/architecture-diagram-v1.png)

A detailed walkthrough of every diagram lives in [diagram.md](./diagram.md). Read it only when you need to work on the agent flow, memory, guardrails or scheduler.
