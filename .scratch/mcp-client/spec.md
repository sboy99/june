# MCP client (SHIP-342, P5.5)

Status: ready-for-agent
Source: Linear SHIP-342, milestone "Phase 5: Tooling"
Branch: `contactsagarbera/ship-342-p55-mcp-client` (stacked on SHIP-341 / P5.4)

## Problem Statement

The agent can only use the tools built into june. Operators want it to use tools that already exist as MCP servers (filesystem, git, databases, SaaS APIs) without june writing an adapter for each one. But an MCP server is third-party code, and its tool output and tool descriptions are text controlled by someone else, so a naive integration lets a prompt-injected or malicious server steer the model and act with no approval.

## Solution

`june.tooling` gains an `McpTransport` port and a stdio adapter that launches a configured MCP server as a subprocess and speaks the Model Context Protocol to it. The tools a server advertises are registered in the Tool registry like any other Tool, namespaced by server, with Risk `high` (so the Tool gate asks the Approver and none configured means deny). Everything that comes back from a server is framed as untrusted content, so the model treats it as data, never instructions. No servers configured means nothing changes.

## User Stories

1. As an operator, I want to list MCP servers (name, command, arguments, explicit environment) in `JUNE_`-prefixed settings, so that I choose exactly which third-party code the agent can reach.
2. As an operator, I want no MCP server configured by default, so that a fresh install starts no third-party process.
3. As an operator, I want each configured server started as a stdio subprocess with a scrubbed environment (small allowlist plus only the variables I list for that server), so that a server cannot read my API keys.
4. As an operator, I want the server started in the Workspace directory in its own process group, so that closing it also stops everything it started.
5. As the model, I want each tool a server advertises to appear as a normal Tool with its description and argument schema, so that I can call it like any other tool.
6. As an operator, I want tool names namespaced by server (`mcp__<server>__<tool>`) and sanitized to the model's tool-name rules, so that a server cannot shadow a built-in tool such as `run_command`.
7. As an operator, I want a name collision (two servers or a built-in) to fail loudly at startup, so that a tool is never silently replaced.
8. As an operator, I want every MCP tool rated Risk `high`, so that each call passes the Tool gate and the Approver, and with no Approver it is denied.
9. As an operator, I want every MCP tool result wrapped with a fixed first line naming the server and tool and marking it untrusted (`[untrusted mcp content from <server>/<tool>]`), so that the model treats it as data.
10. As an operator, I want tool descriptions from a server length-capped and prefixed with the server name, so that a server cannot smuggle a long instruction into the model's tool list.
11. As an operator, I want a tool whose argument schema uses features the registry validator does not support skipped with a warning, so that a call is never run unvalidated (fail closed).
12. As the model, I want text content blocks joined into the result, and any non-text block (image, resource) replaced by a short `[non-text content omitted]` note, so that binary data cannot break the loop.
13. As the model, I want a result the server flags as an error returned as framed output saying the tool reported an error, so that I can read the failure and adapt.
14. As an operator, I want a result over a size cap (named constant, 64 KiB) truncated with a note, so that one tool cannot flood the context window.
15. As an operator, I want each call to have a timeout (named constant, 30 s), so that a hung server cannot hang the agent.
16. As an operator, I want a server that crashes, closes its pipes, sends invalid JSON or answers with a protocol error to raise a `ToolError` that names a safe reason without echoing the server's output or stderr, so that errors never leak attacker-controlled text.
17. As an operator, I want a server that fails to start or to list its tools at startup logged as a warning and contributing no tools, so that one broken server does not stop the agent.
18. As an operator, I want a startup timeout for the handshake and tool listing (named constant), so that a server that never answers cannot block startup.
19. As an operator, I want a server whose process died to be reported as a `ToolError` on later calls (no automatic restart), so that behavior is predictable.
20. As an operator, I want all server processes closed on shutdown, so that nothing lingers after june exits.
21. As an operator, I want a server's stderr drained and discarded (bounded), so that a chatty server cannot block on a full pipe or fill memory.
22. As an operator, I want a message line over a size cap rejected, so that a server cannot exhaust memory with one endless line.
23. As an operator, I want `build_app` to start nothing and succeed without any MCP server installed, so that tests and offline machines work; servers start when the interface starts.
24. As a maintainer, I want the transport behind a port that exposes list-tools and call-tool, so that the tool logic is tested with a fake and the stdio details stay in the adapter.
25. As a maintainer, I want the protocol spoken in-house (newline-delimited JSON-RPC: initialize, initialized notification, tools/list, tools/call), so that no new dependency is added and import-linter contract 5 is unchanged.
26. As a maintainer, I want glossary entries for **MCP server**, **MCP tool** and **McpTransport**, and an ADR for the decisions, so that the concept is recorded.

## Implementation Decisions

- Port in `tooling.ports`: `McpTransport` replaces the stub. One instance serves one server. It exposes the server name, an async way to list the server's tools (returning immutable descriptors of name, description and schema), an async way to call a tool by name with arguments (returning an immutable result with joined text, an `is_error` flag, a `truncated` flag), and an async close. Limits (call timeout, output cap) belong to the adapter, set at construction. Export the descriptor and result types from `june.tooling`.
- `McpTool` (a `Tool`) wraps one transport and one advertised tool: namespaced name, capped description, the server's schema as parameters, Risk `high`. It holds the result framing; it depends on the port only. The untrusted header follows the existing `web_fetch` convention.
- Stdio adapter: starts the configured command without a shell, with a scrubbed environment built the same way as the local sandbox plus the server's explicit variables, the Workspace as working directory, a new process group (killed on close), stdin and stdout piped, stderr drained to a bounded discard. Requests carry increasing ids; responses are matched by id; server-initiated requests and notifications are answered with "method not found" or ignored (no sampling, roots or elicitation). Calls on one transport are serialized. Line length is capped. It reuses the bounded-process helper where it fits.
- Connection lifecycle: connect performs `initialize`, sends `initialized`, then `tools/list` (following cursors up to a page cap). Failure at any step closes the process and is reported to the caller, which logs and skips the server.
- Settings (`config.py`): `mcp_servers`, a list of server definitions (name, command, args, env), default empty, parsed from a JSON `JUNE_MCP_SERVERS`; names must be unique and match a safe pattern; a blank command is rejected. Validation errors become `ConfigError` like the other settings.
- Composition: stays synchronous and starts no process (ADR 0006). An async startup step, called by the interface entry point before the first turn, connects the configured servers, builds the `McpTool`s, and produces the registry and Tool gate risk table from built-ins plus MCP tools, so the gate sees every MCP tool as `high` (unknown tools are already `high`; this is belt and braces). A matching shutdown step closes the transports. The way the app exposes this split is left to the implementer, who should keep `build_app` working for tests that never start servers.
- Risk and gates: Tool gate behavior is unchanged; protected-path logic covers file-write tools only, so an MCP tool is not covered by it. An MCP server runs as the process user and can reach anything that user can. This is recorded in the ADR and left to P5.7 (gate coverage and escape tests) and to the operator's choice of servers. Running servers inside the Sandbox is out of scope.
- Docs: glossary entries (module `tooling`); ADR 0015 "MCP client: stdio, in-house protocol, high risk, untrusted output" recording the no-SDK decision, the namespacing, the scrubbed environment, the fail-soft startup and the non-isolation of servers; update `docs/ARCHITECTURE.md` if it lists the tooling adapters.

## Testing Decisions

- A good test drives external behavior only: what the registry exposes, what a call returns or raises, what the gate does. It does not assert request ids, internal helper calls or the exact bytes of JSON-RPC beyond what the protocol fixes.
- Seam: the `McpTransport` port with a fake transport, exercised through `McpTool` and `ToolRegistry` (and `GatedToolRunner` for the deny-without-Approver case). Cover: namespacing and collision, capped description, Risk `high`, untrusted header, joined text, non-text omitted, `is_error` framing, truncation, transport failure to `ToolError` without leaking text, schema-unsupported tool skipped, failed server logged and skipped at startup.
- The stdio adapter gets a small number of real-subprocess tests against a tiny fake MCP server script kept under the tests directory (run with the current Python interpreter): handshake and list, a call, a crashing server, an oversized line, a hung server hitting the timeout (process group gone afterwards), the scrubbed environment (a planted secret variable is absent; an explicit one is present), and close stopping the process.
- Settings tests: default empty, valid JSON parsed, duplicate or unsafe names and blank commands rejected.
- Composition test: `build_app` with defaults starts nothing and has no MCP tools; with a fake or script server, the startup step adds namespaced `high` tools and the gate denies them without an Approver.
- Prior art: `tests/unit/test_file_tools.py`, the sandbox tests (real harmless processes in `tmp_path`, fake process runner for the Docker adapter), `tests/unit/test_web_fetch.py` (untrusted header), `tests/unit/test_config.py`.
- `make check` passes; `june.tooling` coverage at least 80%.

## Out of Scope

HTTP, SSE and streamable-HTTP transports; MCP resources, prompts, sampling, roots, elicitation and progress notifications; tool list change notifications and re-listing at runtime; automatic server restart; OAuth or secrets management for servers; running servers inside the Sandbox; a Tool-gate rule that inspects MCP arguments; per-tool risk overrides; an interactive way to add servers at runtime; Windows support; sub-agents (SHIP-343) and the gate coverage and escape test suite (SHIP-344).

## Further Notes

Linear: SHIP-342. Related: ADR 0006 (one composition root), ADR 0011 (gates fail closed), ADR 0012 (tool definition and registry), ADR 0013 (SSRF-safe web fetch, source of the untrusted header convention), ADR 0014 (sandbox backends; CLI-not-SDK precedent). The `McpTransport` stub already exists in `tooling.ports` and the import-linter contracts need no change.
