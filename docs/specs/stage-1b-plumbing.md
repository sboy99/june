# Stage 1b spec: Plumbing and hardening

Source: "Agent Build Stages" design doc, stage S1b. Effort estimate: about 1 to 2 weeks, one engineer.
Vocabulary follows [GLOSSARY.md](../../GLOSSARY.md). Builds on [Stage 1](./stage-1-talking-agent.md). Decisions: [ADR-0001](../adr/0001-sqlite-single-store.md), [ADR-0002](../adr/0002-modular-monolith-manual-di.md), [ADR-0005](../adr/0005-extraction-handoff-through-jobs-table.md), [ADR-0010](../adr/0010-user-delete-tombstones-the-audit-log.md).

## Goal

Add the cross-cutting plumbing every layer needs: logs, typed errors, ids and time, lifecycle, health, resilience, auth, dedupe, prompt versions, snapshots, metrics, and user data export and delete. S1b was planned after S0 and S1, and it is built after S6, so it is a retrofit into existing modules. Existing behaviour must not change except where stated.

## Non-goals

No multi-user administration, no token-management UI, no log rotation, no Biome, no new fake model, no dashboard, no Litestream or nightly snapshot (optional deploy extras), no alert delivery (arrives with the Alerter), no recall hit-rate metric (it needs its own Eval).

## Decisions settled in the design interview

| # | Decision |
| - | -------- |
| 1 | Ship as stacked PRs, one issue each (see Slices). Clock, ids and logger come first. |
| 2 | Minimal auth: bearer token on every route once one exists, a hashed `api_tokens` table, a token bucket per user. Tokens map to the one configured user. |
| 3 | No `pino`, no logging dependency. A small `JsonLogger` writes JSON lines to stdout behind `ILogger`. |
| 4 | `IIdGenerator` emits ULIDs for new rows. Existing UUID rows are not backfilled. Every `crypto.randomUUID()` and ad-hoc `now` or `newId` option is replaced by `IClock` and `IIdGenerator` in one sweep. |
| 5 | One `Lifecycle` class replaces both apps' signal handling. The worker's `stopping` flag becomes one of its hooks. |
| 6 | User delete tombstones audit rows instead of removing them (ADR-0010). |
| 7 | Dedupe uses an optional `Idempotency-Key` header, a table, a 24 h TTL, and replays return the original Turn's result. |
| 8 | `CircuitBreaker` is per model. Default: open after 3 consecutive failures, 30 s cooldown, half-open with one probe. `RetryPolicy` (backoff with jitter) covers only same-model retries on 429 and 5xx before the first chunk. |
| 9 | A per-call gateway deadline, `JUNE_MODEL_DEADLINE_MS`, default 120 s. A hit is a retryable `ModelError`, and the breaker counts it. |
| 10 | `JuneError` base class with `ModelError`, `ToolError`, `GuardDeniedError`, `BudgetExceededError`, `ConfigError`. Existing provider and embedder errors are re-parented. `safeErrorText` stays. |
| 11 | Config work is limited to `ConfigError` listing every bad variable, startup checks of derived resources, and `SecretStore` scope checks at startup. |
| 12 | `/healthz` is liveness. `/readyz` checks june.db, sqlite-vec and a cached (30 s) 1-token `small`-tier call. The worker writes a `worker_heartbeat` row, reported as "worker: stale" without failing readiness. |
| 13 | `PromptRegistry` returns `{text, versionId}` with a content-hash version id, carried on every model-call span. All prompts move to `prompts/*.md` now. |
| 14 | `MigrationRunner` snapshots with `VACUUM INTO` into `data/snapshots/` before pending migrations, keeps the last 3. |
| 15 | `IMetrics` (counter, histogram) with an in-memory implementation flushed to a JSONL file per process. Only what exists today is instrumented. |
| 16 | No Biome. Reuse `FakeModelGateway` behind `JUNE_FAKE_MODEL=1`. Add `bun run seed`. |
| 17 | `IUserDataSource { name, tables, export, delete }` in core, one per repository family, passed to `UserDataService` by the composition root. |
| 18 | Export is one JSON file without embeddings. `june export`, `june delete --yes`, backed by `POST /user/export` and `DELETE /user` with an `X-Confirm-Delete: <user_id>` header. Delete revokes tokens and leaves one `user.deleted` audit row. |
| 19 | `june token create` prints the plaintext once and stores a SHA-256 hash. Loopback without tokens stays open. The first token flips the API to require one. A non-loopback `HOST` with no token refuses to start. |
| 20 | Token bucket per user: 30 requests per minute, burst 10, message-creating routes only, 429 with `Retry-After`. A duplicate key while the first run is streaming gets 409. |
| 21 | The app does not rotate logs. `deploy/` documents the 14-day rule. Delete cannot reach log lines, and the docs say so. |

## Slices

Each slice is one issue and one PR, stacked in this order.

1. **Clock and ids.** `IClock`, `IIdGenerator`, `SystemClock`, `UlidGenerator`, the repo-wide sweep. Creates `src/platform`.
2. **Logger and errors.** `ILogger`, `JsonLogger` (child loggers bound to the Envelope, redaction with Gate 1's patterns, no prompt or tool text), `JuneError` hierarchy, `ErrorMapper` in `apps/api/shared`. Replaces the `console.warn` sites.
3. **Lifecycle, health, config.** `Lifecycle`, `HealthService`, `worker_heartbeat`, `ConfigError` and startup checks, `JUNE_FAKE_MODEL`, `seed`.
4. **Gateway resilience.** `RetryPolicy`, `CircuitBreaker`, the overall deadline.
5. **Inbound protection.** `InboundDeduper`, then `TokenAuth` and `TokenBucketLimiter`, `june token`.
6. **Prompts, snapshots, metrics.** `PromptRegistry` and the prompt move, `MigrationRunner` snapshots, `IMetrics`.
7. **User data.** `IUserDataSource`, `UserDataService`, audit tombstoning, export and delete routes and CLI commands. Built (issue #136): the sources are `memories` (delete goes through `IMemoryAdmin.forgetAll`, then removes `memory_ops`), `jobs` (matched by `payload.userId`), `tool_calls`, `schedules`, `learning`, `skills`, `skill_files`, `workspaces`, `inbound` (API tokens are removed, which revokes them, and Idempotency keys) and `conversations` (messages, sessions, the `users` row), passed in that order, which is foreign-key order. `UserDataService.delete` runs them in one `IUnitOfWork` (`BEGIN IMMEDIATE`; a failing source rolls everything back), then tombstones the audit rows and writes one `user.deleted` row under the tombstone. The tombstone is `tombstone:` plus HMAC-SHA-256 of the user id under a random key kept in `kv`; migration 0016 replaces the audit no-update trigger with one that allows only that change and lets a user delete remove that user's `memory_ops` rows. The delete response is `{ counts, auditRowsTombstoned }`; a missing or wrong `X-Confirm-Delete` is 400. `deploy/README.md` holds the 14-day log rule and the list of what delete cannot reach (log lines, trace and metrics files, migration snapshots, Skill git history). Known limit: the unit of work shares the API's one SQLite connection, so a Turn writing during the few milliseconds of a delete joins its transaction.

## Exit criteria (hard Evals, added with their slice)

Suites live in `evals/plumbing/` and `evals/privacy/`.

1. Every log line from a request carries `trace_id`, and a secret scanner over captured logs finds nothing.
2. A bad config stops startup with a `ConfigError` that lists every bad variable.
3. SIGTERM mid-turn finishes or pauses the turn, releases leases, and leaves june.db with a clean WAL checkpoint.
4. A failing provider trips the breaker, and the next call goes to the fallback within one call.
5. A replayed idempotency key runs the turn once.
6. A schema walk fails on any table with a `user_id` column that no `IUserDataSource` claims, and an export-then-delete round trip leaves only tombstoned audit rows.
7. A migration snapshot restores and opens.

## Deferred

Alert delivery (S4's Alerter), metrics dashboards, recall hit rate, Litestream, multi-user tokens.
