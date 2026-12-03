# ADR 0015: MCP client: stdio, in-house protocol, high risk, untrusted output

- Status: accepted

## Context
Operators want june to use tools that already exist as MCP servers. A server is third-party code, and its tool names, descriptions and results are text someone else controls. A naive integration lets a malicious or prompt-injected server shadow built-in tools, smuggle instructions into the tool list or results, read secrets from the environment, or hang the agent.

## Decision
- Transport is stdio only. The `McpTransport` port (`tooling.ports`) serves one server: list tools, call a tool, close. `StdioMcpTransport` is the adapter.
- The protocol is spoken in-house (newline-delimited JSON-RPC: `initialize`, `initialized`, `tools/list` with cursors up to 10 pages, `tools/call`), not through the MCP SDK: no new dependency and import-linter contract 5 stays unchanged, as with the Docker CLI in [ADR 0014](0014-sandbox-backends.md). Server-initiated requests get "method not found"; notifications are ignored (no sampling, roots or elicitation). Calls on one transport are serialized.
- Servers are chosen by the operator in `JUNE_MCP_SERVERS` (JSON; unique names matching `[A-Za-z0-9][A-Za-z0-9-]{0,31}`). None by default.
- A server starts without a shell, with the sandbox's scrubbed environment plus only the variables listed for that server (so `PATH` must be listed to find a command by name, or the command given as an absolute path), the Workspace as working directory and its own process group, killed on close, timeout or any untrustworthy message. Stderr is drained and discarded.
- Tools are namespaced `mcp__<server>__<tool>` and sanitized to the model's tool-name rules, so a server cannot shadow a built-in. A name collision (two servers, a built-in, or two names that sanitize alike) raises `ConfigError` at startup; nothing is silently replaced.
- Every MCP tool has Risk `high`: the Tool gate asks the Approver, and none configured means deny ([ADR 0011](0011-gates-fail-closed.md)).
- Descriptions are prefixed with the server name and capped (500 characters, whitespace collapsed). Results start with `[untrusted mcp content from <server>/<tool>]` (the `web_fetch` convention of [ADR 0013](0013-ssrf-safe-web-fetch-connection-policy.md)); a server error flag adds a line, non-text content becomes `[non-text content omitted]`, and output over 64 KiB is truncated with a note.
- A tool whose schema uses features the registry validator does not check (anything beyond `type`, `enum`, `required`, `properties`, `additionalProperties: bool` and descriptive keys; `items` is accepted but its contents are not validated) is skipped with a warning, so a call never runs unvalidated.
- Failures raise `ToolError` with a safe reason and never echo server output or stderr: timeout (30 s per call), crash, closed pipe, invalid JSON, a line over 1 MiB, a protocol error. A dead server stays dead (no restart).
- Startup is fail-soft: a server that cannot start, answer the handshake (10 s) or list its tools is logged and skipped. `build_app` stays synchronous and starts nothing ([ADR 0006](0006-one-composition-root.md)); `start_mcp_servers` (called by the CLI before the first turn) returns an app with the extended registry and gate, and `stop_mcp_servers` closes every transport.

## Consequences
An MCP server is not isolated: it runs as the process user and can reach anything that user can; the scrubbed environment only keeps secrets out of its environment. The Tool gate's protected-path logic covers file-write tools only, so it does not inspect MCP arguments. Gate coverage and escape tests are left to P5.7; running servers inside the Sandbox, HTTP transports, tool list change notifications and restarts are out of scope. Untrusted framing reduces, but does not remove, the risk of prompt injection through results.

## Alternatives considered
- The MCP SDK: new dependency and vendor import for a small protocol subset.
- A lower risk for read-only looking tools: the server's own claims cannot be trusted.
- Inheriting the process environment: leaks API keys to third-party code.
- Failing startup when a server is broken: one bad server would stop the agent.
