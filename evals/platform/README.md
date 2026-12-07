# Platform smoke tests (S0 D10)

Minimal real calls under Bun. Run by `bun evals/run.ts` (suite `platform`) and in CI.

| Test | Checks | Result | Fallback if it fails |
| ---- | ------ | ------ | -------------------- |
| `sqlite-vec.test.ts` | load extension, in-memory `vec0` table, one KNN query | pass (Bun 1.4.4; on macOS it uses Homebrew SQLite via `Database.setCustomSQLite`, since system SQLite blocks extensions) | Brute-force cosine over BLOB columns in TypeScript, behind the same recall interface |
| `mcp.test.ts` | MCP SDK client lists tools of an in-process server (`InMemoryTransport`) | pass | Hand-rolled JSON-RPC over stdio for `tools/list` and `tools/call` |
| `otel.test.ts` | create and export one span (`InMemorySpanExporter`) | pass | Minimal in-house span recorder keyed by the `audit_log` trace id |

A failing smoke test is replaced by a test of the chosen fallback and the table above is updated, so the suite stays green and exit criterion 5 stays documented.
