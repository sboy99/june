# ADR 0016: Sub-agents: allowlisted tools, depth 1 by construction, gated calls, untrusted output, Risk low

- Status: accepted

## Context
Independent subtasks (read three documents, check four URLs) fill the main context and run one after another. Helpers fix that, but a helper that can delegate, write files or run commands multiplies the damage of a prompt-injected page, and unbounded delegation burns tokens.

## Decision
- `delegate` (`tooling.DelegateTool`) takes 1 to 4 goals and runs each in a Sub-agent, concurrently (`asyncio.TaskGroup`, so cancelling the call cancels every goal). Results come back in goal order. One goal failing, timing out or raising is contained to its own block.
- The `SubAgentRunner` port (`tooling.ports`) runs one goal; `runtime.SubAgentLoopRunner` implements it with a fresh `AgentLoop` and the unchanged `Budget`. The prompt is a fixed helper instruction plus the goal: no Session, history, memory or persona.
- Depth limit 1 by construction: the helper tool set is an allowlist (`JUNE_SUB_AGENT_TOOLS`, default `read_file`, `web_fetch`) applied to a gated runner over a registry that does not contain `delegate`; settings also reject `delegate` in the allowlist. There is no depth counter to bypass. Allowlisted names with no registered tool are warned about and ignored (an MCP server may be absent); MCP names are checked after `start_mcp_servers`.
- Every helper tool call passes the Tool gate ([ADR 0011](0011-gates-fail-closed.md)): a `high` Risk tool in the allowlist is denied without an Approver. The helper registry gate and the main gate are separate instances built by the same function, so they apply the same rules.
- Each Sub-agent has its own Budget (default 5 steps, 20000 tokens, 60 s, usual repeated-call guard). Each goal is also bounded by the time cap through `asyncio.timeout`, so a hung model call cannot hang the turn.
- Output is untrusted ([ADR 0013](0013-ssrf-safe-web-fetch-connection-policy.md) convention): each block starts with `[untrusted sub-agent output for goal <n>]`, answers are capped at 8 KiB. A Sub-agent that did not answer yields only its Loop stop name; the stop name is also checked against a safe pattern before echoing, and no helper text appears in failure notes.
- Goals are model-authored, so the Input gate is not applied to them. With the default allowlist helpers cannot write, so the Memory-write gate is unreachable; if an operator allowlists a write tool, the Tool gate's protected-path rules still apply. The End-loop gate still checks the main agent's final reply.
- `delegate` is Risk `low`: it does nothing itself, and its Sub-agents' calls are gated one by one.
- Logs per Sub-agent: goal number, Loop stop, steps and token usage; never goal or answer text. The trace id comes from the request context variables.
- Composition ([ADR 0006](0006-one-composition-root.md)): `wire_tooling` (via `with_delegate` and `gate_registry`) builds `delegate`, the gated runner and the main loop from a base registry (built-in plus MCP tools). `start_mcp_servers` re-runs it so helpers see the final registry and rebuilds the main `AgentLoop` and `ChatService` with the new runner. The main loop is now given the gated runner, so registered tools are reachable from a chat turn.
- `ToolRegistry` argument validation checks the `type` of array `items`.

## Consequences
A helper that reads a hostile page can still return hostile text; framing and the main agent's own gates are the defence. Helpers share the main model and rate limits. A failed goal loses its partial work. No streaming of helper progress.

## Alternatives considered
- A depth counter: can be bypassed or forgotten; removing the tool is simpler.
- Risk `medium` or `high` for `delegate`: would ask for approval twice, while the real actions are gated anyway.
- Passing the user's history to helpers: leaks private context and costs tokens.
