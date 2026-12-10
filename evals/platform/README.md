# Platform smoke tests (S0 D10)

Minimal real calls under Bun. Run by `bun evals/run.ts` (suite `platform`) and in CI.

| Test                 | Checks                                                                   | Result                                                                                                                   | Fallback if it fails                                                                 |
| -------------------- | ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------ |
| `sqlite-vec.test.ts` | load extension, in-memory `vec0` table, one KNN query                    | pass (Bun 1.4.4; on macOS it uses Homebrew SQLite via `Database.setCustomSQLite`, since system SQLite blocks extensions) | Brute-force cosine over BLOB columns in TypeScript, behind the same recall interface |
| `mcp.test.ts`        | MCP SDK client lists tools of an in-process server (`InMemoryTransport`) | pass                                                                                                                     | Hand-rolled JSON-RPC over stdio for `tools/list` and `tools/call`                    |
| `otel.test.ts`       | create and export one span (`InMemorySpanExporter`)                      | pass                                                                                                                     | Minimal in-house span recorder keyed by the `audit_log` trace id                     |

## Failure policy (D10)

The `platform` suite is a soft suite in `evals/run.ts` (`SOFT_SUITES`). It always runs and its output is always reported, but a failing smoke test does not fail `bun evals/run.ts` or CI for the rest of S0. Instead the failure is recorded with its fallback: whoever sees the failure edits the table above, setting `Result` to `fail (date, error) - fallback in use` and adding a test of the chosen fallback. Every fallback in use must be recorded here. A missing suite directory or missing test file still fails the run.

The secrets canary scanner guards exit criterion 3, so it lives in `evals/redteam/`, which is not soft. The platform tests are excluded from the root `bun test` (`bunfig.toml`) so that they only run, and are only reported, through `bun evals/run.ts`.
