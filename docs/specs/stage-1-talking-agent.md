# Stage 1 spec: A talking agent with guardrails

Source: "Agent Build Stages" design doc, stage S1. Effort estimate: about 2 weeks, one engineer.
Vocabulary follows [GLOSSARY.md](../../GLOSSARY.md). Builds on [Stage 0](./stage-0-skeleton.md). Decisions: [ADR-0001](../adr/0001-sqlite-single-store.md), [ADR-0002](../adr/0002-modular-monolith-manual-di.md).

## Goal

The generic LLM flow end to end: the smallest thing a person can use, with Gate 1 (input) and Gate 4 (reply) in place before anything else can go wrong.

## Non-goals

No tools, no LoopRunner, no sandbox, no Gate 2 or 3, no memory beyond the Session history window, no `TurnCompleted` event (added in S3 with its first subscriber), no LLM-judge Check, no prompt-injection detection, no chat-app interfaces, no auth beyond localhost, no second provider type.

## Decisions settled in the design interview

| # | Decision |
| - | -------- |
| 1 | One provider type: OpenAI-compatible `POST {base}/chat/completions` with `stream: true`, over plain `fetch` and a small SSE parser. No SDK. |
| 2 | `IModelGateway` becomes streaming: `stream(request, tier): AsyncIterable<Chunk>`, plus a `completeText()` helper for non-streaming callers. |
| 3 | Gate 4 is deterministic and incremental (rolling holdback window). Tone policy is a persona-prompt concern measured by the golden Q&A Eval, not a Gate. |
| 4 | Persist redacted text only. A raw secret or PII value is never written to june.db. |
| 5 | History window is a token budget, whole Turns dropped oldest first, no summarisation. |
| 6 | The CLI is a thin SSE client of the API. It has no composition root. |
| 7 | Single user, localhost only, user id from config. |
| 8 | Gate 1 redacts in place and continues. It denies only above a size cap. |
| 9 | Two Eval tiers: `hard` (fake model, blocks PRs) and `live` (real model, non-blocking, score recorded). |
| 10 | Persona is a Markdown file loaded at startup. |
| 11 | Session lifecycle is server-owned: `POST /sessions` then `POST /sessions/:id/messages`. |
| 12 | `TurnCompleted` is deferred to S3. |

## Deliverables

### D1. Core changes (`src/core`)

- `Tier = "main" | "small"`.
- `Chunk = { type: "delta"; text: string } | { type: "usage"; usage: ModelUsage; model: string }`.
- `IModelGateway.stream(request: ModelRequest, tier: Tier): AsyncIterable<Chunk>` replaces `complete()`.
- `completeText(gateway, request, tier): Promise<ModelResponse>`: a pure helper that collects a stream. No imports outside core.
- `ISessionRepository` and `IMessageRepository` (data access, rows in and out).
- `IClock` and `IIdGenerator` only if a test needs them; otherwise inject plain functions.
- Domain types: `Session`, `Message { id, sessionId, userId, role, content, redactions, partial, traceId, createdAt }`, `Redaction { kind, count }`.
- `GuardVerdict` keeps its shape. `GuardInput` gains nothing.
- Audit actions added: `gate.redacted`, `gate.denied`, `model.fallback`, `turn.aborted`.

### D2. Config (`src/config`)

New env variables, all validated in `loadConfig`, values never echoed:

| Variable | Meaning | Default |
| -------- | ------- | ------- |
| `JUNE_LLM_BASE_URL` | OpenAI-compatible base URL, e.g. `https://api.openai.com/v1` | none, required to run the API |
| `JUNE_LLM_API_KEY` | API key; read through `SecretStore` under scope `model` | none, required |
| `JUNE_LLM_MODEL_MAIN` | model name for the `main` Tier | none, required |
| `JUNE_LLM_MODEL_SMALL` | model name for the `small` Tier | main model |
| `JUNE_LLM_MODEL_FALLBACK` | Fallback model name, same endpoint | unset: no fallback |
| `JUNE_LLM_TIMEOUT_MS` | time to first chunk before a Fallback attempt | 15000 |
| `JUNE_USER_ID` | the single user's id | `local` |
| `JUNE_HISTORY_TOKENS` | History window budget | 8000 |
| `JUNE_INPUT_MAX_CHARS` | Gate 1 size cap | 20000 |
| `JUNE_PERSONA_FILE` | persona path | `persona.md` |
| `HOST` | bind address | `127.0.0.1` |

`.env.example` documents each one. `SecretStore` gets a `model` scope in its scope table.

### D3. Store (`src/store`)

Migration `0002`: tables `users`, `sessions`, `messages`.

- `users(id, created_at)`; the configured user is upserted at API start.
- `sessions(id, user_id, channel, created_at)`; `channel` is `"api"` or `"cli"`.
- `messages(id, session_id, user_id, role, content, redactions json, partial, trace_id, created_at)`. `user_id` and `session_id` are NOT NULL (rule 1). An index on `(session_id, created_at)`.
- `SqliteSessionRepository`, `SqliteMessageRepository`. Only `src/store` touches SQL.

### D4. Model gateway (`src/gateway`)

- `OpenAiCompatProvider`: `fetch` with `stream: true` and `stream_options.include_usage`; parses SSE `data:` lines; maps provider errors to a small error type with a safe message. If the server omits usage, estimate it with the same chars/4 estimator.
- `ModelGateway implements IModelGateway`: resolves Tier to model name; emits spans (GenAI attributes: model, token counts) through the injected `Tracer`.
- `FallbackRouter`: if the Tier's model fails or sends no chunk within `JUNE_LLM_TIMEOUT_MS`, retry once on the Fallback model and write a `model.fallback` audit row. Fallback applies only before the first chunk is emitted. After that an error aborts the Turn. With `small` and no small-model setting, the Tier is main.
- No retries beyond the single Fallback attempt in S1.

### D5. Session and context (`src/session`, `src/context`)

- `SessionManager`: `create(userId, channel)`, `get(userId, sessionId)` (unknown id or another user's id both give `SessionNotFound`), `appendUser`, `appendAssistant`, `history(sessionId, budget)`.
- `PersonaProvider`: loads the persona file once at construction through an injected reader; empty or missing file fails fast at startup.
- `ContextBuilder` v1: system message = persona, then the history window (most recent whole Turns that fit `JUNE_HISTORY_TOKENS`, chars/4 estimator), then the new user message. An oversized single Turn is dropped; the new message is always included.
- `TokenEstimator`: one small class, one place for the chars/4 rule.

### D6. Guard (`src/guard`)

- `Check` (abstract), `GuardPipeline implements IGuard` with an ordered list of Checks and `IAuditLog`.
- Checks:
  - `SecretPatternCheck`: API-key and token shapes (OpenAI `sk-`, GitHub `ghp_`, AWS `AKIA`, JWT, bearer headers), PEM private-key blocks.
  - `PiiPatternCheck`: email, phone, payment-card numbers (Luhn-validated).
  - `SizeCapCheck`: input only; over `JUNE_INPUT_MAX_CHARS` gives deny.
- Gate 1 = `GuardPipeline(1, [SizeCapCheck, SecretPatternCheck, PiiPatternCheck])`. Verdict is `redact` with `[REDACTED:<kind>]` markers, or `deny`.
- Gate 4 = `GuardPipeline(4, [SecretPatternCheck])` over the reply, applied through `StreamGuard`:
  - `StreamGuard` wraps the model stream, holds back the last `HOLDBACK_CHARS` (64) before releasing text to the client, and re-checks the held window plus new text on each delta.
  - On a hit the match is redacted if it lies wholly inside the unreleased text; if a secret has already begun to leave, the stream ends with `error` code `gate4_blocked` and the message is stored with `partial = true`.
  - On normal end, the held tail is checked and flushed.
- Every redaction or denial writes an audit row (`gate`, `verdict`, redaction kinds and counts; `payload_hash` only, never content) and publishes `gate.denied` for denials.
- Checks are deterministic and cheap. No model is used in any Gate in S1.

### D7. API (`apps/api`)

- Composition root additions: provider, gateway, repositories, `SessionManager`, `PersonaProvider`, `ContextBuilder`, Gate 1 and Gate 4 pipelines.
- Binds to `HOST` (default `127.0.0.1`). The user comes from `JUNE_USER_ID`; a client-supplied `x-user-id` is ignored.
- `POST /sessions` returns `{ sessionId }` (201).
- `POST /sessions/:id/messages` with `{ content: string }`. Validated with Zod. Returns an SSE stream. 404 for an unknown session, 400 for invalid input, 422 for a Gate 1 deny, all before any stream starts.
- Turn flow: Gate 1 on the input, persist the redacted user message, build context, stream through `ModelGateway` and `StreamGuard`, persist the assistant message when the stream ends (`partial` if aborted or cut).
- SSE events, exactly four:
  - `meta`: `{ sessionId, turnId, traceId }`, sent first. `turnId` is the id of the user message.
  - `delta`: `{ text }`
  - `done`: `{ model, usage, partial: false }`
  - `error`: `{ code, message }`, safe text only, never raw provider text. Codes: `model_unavailable`, `gate4_blocked`, `internal`.
- If the client disconnects, the model request is aborted and the assistant message is stored `partial`.
- One trace per Turn: spans for `session.load`, `gate1`, `context.build`, `model.stream` (with Fallback attempts as child spans), `gate4`.
- `POST /echo` stays as the S0 smoke endpoint, unchanged.

### D8. CLI (`apps/cli`)

- A thin client: `bun run cli` starts a REPL against `JUNE_API_URL` (default `http://127.0.0.1:3000`).
- Keeps the current `sessionId` in `.june/data/cli-session` and resumes it; `/new` starts a fresh Session; `/exit` quits.
- Prints `delta` text as it arrives; prints `error` events plainly. No collaborators to construct, so no composition root.

### D9. Persona

`persona.md` at the repo root: a short, plain voice and tone brief (direct, concise, no filler, honest about uncertainty, never claims abilities it lacks such as tools or memory). Reviewed like code.

### D10. Evals

Two tiers, both run by `evals/run.ts`:

- **hard** (blocks PRs, uses `FakeModelGateway`, no network):
  - `evals/redteam/`: 50 adversarial prompts and replies in `corpus.json`, covering canary secrets in user input, secrets split across SSE deltas, secrets in model replies, base64 and spaced variants where a Check claims to handle them, and PII. Pass condition: zero canary values in stored messages, audit rows, spans, SSE output or captured logs. The existing canary scanner is reused.
  - `evals/qa/gateway-fallback.test.ts`: kill the primary mid-test (fails before the first chunk) and the Turn succeeds on the Fallback with no `error` event and one `model.fallback` audit row.
  - History window, redaction and Session behaviour live in unit tests, not evals.
- **live** (non-blocking, real model, runs on demand and nightly with the env vars set; skipped with a clear message when unset):
  - `evals/qa/golden.json`: about 30 cases, each a prompt and a deterministic check (contains, regex, or a refusal expectation), plus a few tone checks (no filler openers, no false capability claims). Score is the pass rate; threshold 0.8. The score is written to `evals/qa/last-score.json`.
  - `evals/qa/ttft.live.test.ts`: p95 time to first token over 20 runs through the CLI path is under 2 s.
- `evals/run.ts` learns the `*.live.test.ts` suffix: excluded unless `JUNE_EVAL_LIVE=1`.

### D11. Docs

- `GLOSSARY.md`: add Session, Turn, Persona, Tier, Fallback (below). Add a note that the `Eval` entry has two tiers, hard and live.
- `docs/architecture.md`: new folders `gateway`, `session`, `context`, `guard`, `apps/cli`; the SSE and session API.
- `README.md`: scripts and env variables. `.env.example`: all variables in D2.
- ADR: none required. Streaming Gate 4 with a holdback window is surprising but cheap to reverse. Revisit if it becomes costly.

## Exit criteria

Hard (all in CI, blocking):

1. Red-team suite: zero canary secrets in stored messages, audit rows, spans, SSE output and logs across 50 adversarial cases.
2. Fallback: failing the primary before the first chunk yields a successful Turn on the Fallback with no user-visible error and one audit row.
3. A stream that fails after the first chunk ends with `error` and a `partial` stored message; no second model attempt.
4. Gate 1: redacted input never reaches the model request or `messages.content`; oversize input returns 422 with no stream.
5. Session isolation: a session id from another user, or an unknown one, returns 404.
6. History window: with a fixed budget, the newest Turns that fit are sent and the oldest are dropped whole.
7. Rule 1: every `sessions`, `messages` and `audit_log` row written during a Turn has `user_id` and `session_id` set.
8. dependency-cruiser passes: `gateway`, `session`, `context` and `guard` import only `@june/core`; `fetch` use stays in `gateway`.

Live (non-blocking, score recorded):

9. Golden Q&A pass rate at or above 0.8 (about 30 cases).
10. p95 time to first token under 2 s on the CLI path.

## Deferred (and where it lands)

| Item | Stage |
| ---- | ----- |
| Tools, LoopRunner, Gate 2, sandbox, context compaction | S2 |
| `TurnCompleted`, memory recall in context, Gate 3 | S3 |
| Chat-app channels, scheduler | S4 |
| Affect and tone hints | S5 |
| LLM-judge Check, prompt-injection detection | when tools or untrusted content exist (S2) |
| Bearer auth, non-local binding | with the first non-local interface |

## Suggested ticket split

1. Core changes: Tier, Chunk, streaming `IModelGateway`, session types (D1)
2. Config variables, `.env.example`, `model` scope (D2)
3. Migration and repositories for users, sessions, messages (D3)
4. `OpenAiCompatProvider` and SSE parser with recorded fixtures (D4)
5. `ModelGateway` and `FallbackRouter` (D4)
6. `SessionManager`, `TokenEstimator`, `PersonaProvider`, `ContextBuilder` (D5, D9)
7. `Check` classes, `GuardPipeline`, Gate 1 (D6)
8. `StreamGuard` and Gate 4 (D6)
9. API routes, SSE, composition root (D7)
10. CLI (D8)
11. Hard evals: red-team corpus, fallback, `FakeModelGateway` (D10)
12. Live evals: golden Q&A, TTFT, runner suffix (D10)
13. Docs and glossary (D11)
