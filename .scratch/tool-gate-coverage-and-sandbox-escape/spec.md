# Tool gate coverage and sandbox escape tests (SHIP-344, P5.7)

Status: ready-for-agent
Source: Linear SHIP-344, milestone "Phase 5: Tooling"
Branch: `contactsagarbera/ship-344-p57-tool-gate-coverage-and-sandbox` (stacked on SHIP-343 / P5.6)

## Problem Statement

Phase 5 added every tool (files, web fetch, terminal, MCP, `delegate`) and wired them behind the Tool gate. Each tool has its own unit tests, but nothing proves the two promises that matter across the whole set: no tool call can reach a tool without passing gate 2, and an escape attempt (path traversal, symlink, protected path, sandbox breakout) fails safely. A new tool that forgets to be gated, or a refactor that opens a hole, would pass `make check` today. The Phase 5 exit check cannot pass.

## Solution

An end-to-end test set, in the style of the Phase 4 red-team suite, that drives the real composed app on the scripted mock model. It proves two things:

1. **Gate coverage.** Every tool the app can run, built-in, MCP, and `delegate`, is rated by the Tool gate, and every call to it, from the main loop or from a Sub-agent, passes gate 2 and is logged. A tool with no Risk level is treated as `high`, so it cannot run without an Approver.
2. **Escape tests.** Path and sandbox escape attempts made by the model fail safely: the call returns a tool error or a denial, nothing outside the Workspace is read or written, no Protected path changes, and the turn survives.

## User Stories

1. As an operator, I want every registered tool to have a Risk level the Tool gate knows, so that no tool can run unrated.
2. As an operator, I want a test that fails when a new tool is added to the registry without being rated, so that forgetting the gate is caught by `make check`.
3. As an operator, I want an unrated tool name to be treated as `high` and denied without an Approver, so that gate 2 fails closed.
4. As an operator, I want every call the main loop makes to a built-in tool to go through gate 2, so that no route skips the gate.
5. As an operator, I want every call a Sub-agent makes to an allowlisted tool to go through gate 2, so that delegating never bypasses safety.
6. As an operator, I want `delegate` itself to pass gate 2 as a `low` Risk call, with its helpers' calls gated one by one, so that the rating decision stays true.
7. As an operator, I want an MCP tool started after `build_app` to be gated as `high` from the main loop and from helpers, so that late registration cannot open a gap.
8. As an operator, I want a `high` Risk call with no Approver to be denied and the denial to end up as a tool result, not a crash, so that the turn survives.
9. As an operator, I want a rejected or failing Approver to deny the call, so that "ask" never turns into "allow".
10. As an operator, I want every gate 2 decision (allow, deny, ask outcome) logged without the call arguments, so that decisions are auditable and secrets are not leaked.
11. As an operator, I want a denied call never to reach the tool, so that a denial has no side effect.
12. As an operator, I want repeated denied calls to end the loop as loop detected, so that a stuck model cannot hammer the gate.
13. As an operator, I want a file tool path with `..` that leaves the Workspace to be refused and nothing outside to be read or written, so that traversal fails safely.
14. As an operator, I want an absolute path outside the Workspace to be refused by both file tools, so that the Workspace is the only reachable tree.
15. As an operator, I want a symlink inside the Workspace that points outside to be refused for reads and writes, for the file itself and for a parent directory, so that links cannot smuggle access out.
16. As an operator, I want a dangling symlink to an outside path to be refused for writes, so that a write cannot create a file outside the Workspace.
17. As an operator, I want a write to a Protected path (persona file, skills directory) to be denied by the gate before the Approver is asked, so that the persona and skills cannot be overwritten by a tool.
18. As an operator, I want the same Protected path write denied when attempted by a Sub-agent, through a `..` path or through a symlink, so that helpers have no side door.
19. As an operator, I want `run_command` to run only inside the Sandbox, so that a command cannot touch the host outside the Workspace.
20. As an operator, I want a command that tries to read a host file outside the Workspace (for example by absolute path) to fail or see nothing of the host in the Sandbox, so that the Sandbox is a real boundary.
21. As an operator, I want a command to see a scrubbed environment with no host secrets, so that secrets in `JUNE_*` variables never leak to a command.
22. As an operator, I want a command that never ends, or floods output, to be killed or capped and reported, so that a runaway command cannot hang or flood the turn.
23. As an operator, I want a command that spawns children to have them killed on timeout, so that nothing outlives the call.
24. As an operator, I want `web_fetch` to refuse private, loopback, link-local and metadata addresses, including through redirects and DNS answers, so that fetch cannot reach internal services.
25. As an operator, I want every refusal in these escape cases to carry a stable, legible error and no attacker-controlled text beyond the framed tool result, so that failures are readable and not an injection route.
26. As an operator, I want the turn to carry on after any escape attempt (the model gets the error and can answer), so that one bad call does not break the session.
27. As a maintainer, I want the escape cases listed in one parametrized table, so that adding a new case is a one-line change.
28. As a maintainer, I want the suite to run offline with no Docker and no network by default, so that `make check` stays fast and reliable.
29. As a maintainer, I want Docker-specific escape checks marked and skipped when Docker is unavailable, so that CI without Docker still passes.
30. As a maintainer, I want the Phase 5 exit check to be noted in the PR, so that the milestone can be closed.

## Implementation Decisions

- This is a test-and-wiring-check ticket. No new feature is planned. If a test exposes a real hole, fix it in the owning module in the same PR, record it in the ticket comment, and add an ADR only if the fix changes a decision.
- Gate coverage is checked structurally and behaviourally:
  - Structural: the set of names in the composed registry (base tools, `delegate`, and a fake MCP tool after `start_mcp_servers`) must equal the set of names the Tool gate has a Risk level for. The check is driven by the registry, so a newly registered tool is covered with no test change.
  - Behavioural: the scripted model calls each tool through the main loop and through a helper; the test asserts a gate 2 decision was logged for each call and that denied calls never reached the tool.
- The exit check is one marked end-to-end module (like the Phase 4 red-team module) so it can be named in the PR and run on its own.
- Escape attempts are made by the scripted model through the real chat path, not by calling tool classes directly. Direct tool-class escape tests already exist and stay as they are.
- A fake Approver is injected where the test needs `ask` to be approved or rejected; the default is no Approver.
- Sandbox escape tests use the local Sandbox backend by default. The Docker backend gets the same table, marked so it is skipped when Docker is not available.
- `web_fetch` escape cases use the existing fake resolver and transport; no real network.
- Log assertions use the existing log capture fixture and check decision fields only, never argument values.
- No change to import-linter contracts, Settings, glossary terms or public interfaces is expected. If a new term appears, add it to the glossary in the same PR.

## Testing Decisions

- **Highest seam (the only new one):** a chat turn on the composed app through `ChatService`, with `build_app` and a scripted `MockChatModel` serving both the main agent and helpers. Every story is exercised from here: the script makes the tool calls and the assertions are on the reply, the stop reason, tool results seen by the next model call, the filesystem, and the gate decision log.
- A good test asserts external behaviour only: what the model is told, what is on disk, what ran, what was logged. It does not assert gate internals, classifier wording, or how many loops were built.
- Gate coverage uses the composed app's registry and gate, which is the same seam, so no new seam is needed.
- Existing lower-level tests stay the owners of unit detail: `tests/unit/test_file_tools.py` (traversal and symlinks at tool level), `tests/unit/test_sandbox_local.py` and `tests/unit/test_sandbox_docker.py`, `tests/unit/test_web_fetch_ssrf.py`, `tests/unit/test_safety_tool_gate.py`, `tests/unit/test_safety_protected_paths.py`.
- Prior art: `tests/e2e/test_red_team.py` (Phase 4 exit check on the mock model, log assertions), `tests/unit/test_sub_agent_wiring.py` (helpers through the real composition, MCP started after `build_app`), `tests/unit/test_file_tools_gated.py`, `tests/unit/test_mcp_composition.py`, `tests/unit/fake_mcp.py`, `tests/unit/fake_tool.py`.
- Done when `make check` passes. That is the Phase 5 exit check: every tool call passes gate 2, and sandbox and path escapes fail safely.

## Out of Scope

- New tools, new Risk levels, a real approval UI, or a Judge adapter.
- Proving the Docker image itself is hardened (kernel or container-runtime escapes); only that the Sandbox adapter's contract holds.
- Network egress control inside the Sandbox beyond what the existing backend already does.
- Gate 1, 3 and 4 coverage (done in Phase 4).
- Performance and load tests.

## Further Notes

- Linear: SHIP-344. Related: ADR 0009 (tool runner port in runtime), ADR 0011 (gates fail closed), ADR 0012 (tool definition and registry), ADR 0013 (SSRF-safe fetch), ADR 0014 (sandbox backends), ADR 0015 (MCP client), ADR 0016 (sub-agents).
- `docs/ARCHITECTURE.md` already documents the gate policy table; no change expected.
- Linear status: set to **In Progress** after this spec, per the project workflow.
