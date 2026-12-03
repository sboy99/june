# Sandboxed terminal (SHIP-341, P5.4)

Status: ready-for-agent
Source: Linear SHIP-341, milestone "Phase 5: Tooling"
Branch: `contactsagarbera/ship-341-p54-sandboxed-terminal` (branched from `main` after SHIP-340 / PR #27 merged)

## Problem Statement

The agent sometimes needs to run a shell command (run tests, inspect files, process data). Handing the model the host shell would let a prompt-injected model read secrets from the environment, wander outside the Workspace, hang the process or flood the context with output.

## Solution

`june.tooling` gains a `Sandbox` port and a `run_command` Tool (Risk `high`, so the Tool gate asks the Approver and none configured means deny). Two adapters implement the port: a local adapter that limits the environment (scrubbed environment variables, Workspace as working directory, timeout, output cap) and a Docker adapter that adds real isolation (no network, dropped capabilities, resource limits, only the Workspace mounted). Settings choose the backend; the safe default is Docker.

## User Stories

1. As the model, I want `run_command(command)` to run a shell command and return its exit code and output, so I can inspect and process files in the Workspace.
2. As an operator, I want every command to start in the Workspace directory, so relative paths mean the Workspace.
3. As an operator, I want the local adapter to run commands with a scrubbed environment (a small allowlist, no inherited API keys or tokens), so a command cannot read secrets from `JUNE_*` variables.
4. As an operator, I want a command that outlives its timeout (named constant, 30 s, configurable) killed together with every child it started, so nothing keeps running after the tool returns.
5. As the model, I want a timeout reported as a clear result (`timed out after N s`), so I can adapt instead of seeing a hang.
6. As an operator, I want combined stdout and stderr capped (named constant, 64 KiB) while it streams, so a command that prints endlessly cannot exhaust memory or the context window.
7. As the model, I want to be told when output was truncated, so I do not treat partial output as complete.
8. As an operator, I want stdin closed, so a command that waits for input fails fast instead of hanging.
9. As an operator, I want output decoded as UTF-8 with undecodable bytes replaced, so binary output cannot break the loop.
10. As an operator, I want a blank command, a command with a NUL byte, or a command over a length cap (named constant, 4000 characters) refused with a `ToolError`.
11. As an operator, I want a non-zero exit code returned as normal output with its code, not raised, so the model can read the failure message.
12. As an operator, I want a command that cannot be started (missing shell, Docker not installed or daemon down) to raise a `ToolError` that names the reason without echoing the command output.
13. As an operator, I want the Docker adapter to run each command in a fresh container with no network, all capabilities dropped, `no-new-privileges`, a memory limit, a process limit, a non-root user and only the Workspace mounted read-write at the container working directory, so a command cannot touch the host or the network.
14. As an operator, I want the container removed after every run, including after a timeout (killed by name), so containers do not pile up.
15. As an operator, I want the backend (`local` or `docker`), the Docker image and the timeout set through `JUNE_`-prefixed settings, with `docker` as the default, so the unsafe local backend is an explicit choice.
16. As an operator, I want `run_command` rated `high` Risk and registered in composition, so every call passes the Tool gate and the Approver.
17. As a maintainer, I want the Docker adapter to call the `docker` command line, not a Docker SDK, so no new dependency is added and import-linter contract 5 stays satisfied.
18. As a maintainer, I want the local adapter documented as limiting the environment only, not as isolation, so nobody mistakes it for a sandbox against a hostile command.
19. As a maintainer, I want a glossary entry for **Sandbox** and **Run command**, and an ADR for the backend decision, so the concept is recorded.

## Implementation Decisions

- Port in `tooling.ports`: `Sandbox` with one async method that takes a command string and returns an immutable `SandboxResult` (exit code, merged output text, `truncated` flag, `timed_out` flag). Replaces the current stub. Limits (timeout, output cap) belong to the adapter, set at construction. Export `SandboxResult` from `june.tooling`.
- `tooling/adapters/` gets a `local_sandbox` adapter and a `docker_sandbox` adapter, and a `run_command` Tool module. The Tool depends on the `Sandbox` port only and holds the argument validation (string, non-blank, length cap, no NUL) and the output framing (a fixed first line with the exit code, then the output, then a truncation or timeout note).
- Local adapter: starts `/bin/sh -c <command>` through asyncio with the Workspace as `cwd`, stdin closed, stdout and stderr merged, a new process group so a timeout kills the whole tree. Environment is built from scratch: a fixed `PATH`, `HOME` set to the Workspace, `LANG`; nothing else is inherited. Reads the pipe in chunks and stops reading past the cap (then kills the group), so memory stays bounded.
- Docker adapter: runs `docker run --rm --name <unique> --network none --cap-drop ALL --security-opt no-new-privileges --memory --pids-limit --user <non-root> -v <workspace>:/workspace -w /workspace <image> sh -c <command>` through the same bounded-read helper. On timeout it runs `docker kill <name>`. The image comes from settings. A non-existent `docker` binary or a daemon error maps to `ToolError` (the CLI exits 125 for daemon and run errors; a command's own exit code is passed through).
- Shared helper for bounded process output and timeout handling so the two adapters do not duplicate it (DRY, at most one small module).
- Settings (`config.py`): `sandbox_backend` (`local` or `docker`, default `docker`), `sandbox_image` (default a small Python image), `sandbox_timeout_seconds` (positive, capped). The Workspace is `workspace_dir`, already created by `build_file_tools`. Composition builds the chosen sandbox lazily (no Docker check at startup, so `build_app` works on a machine without Docker) and adds `RunCommandTool` to the registry.
- Risk `high`: the existing Tool gate sends it to the Approver; no Approver configured denies. The Tool gate's protected-path logic covers file-write tools only, so `run_command` is not covered by it; with Docker only the Workspace is mounted, with `local` the command can reach whatever the process user can. Both are recorded in the ADR and left to P5.7 (gate coverage and escape tests) and to the operator's choice of backend.
- Output is framed with a fixed header and is not marked as Untrusted content here: it is local command output. Gate 1 already wraps fetched content; revisiting this is out of scope.
- Docs: glossary entries for **Sandbox** and **Run command** (module `tooling`); ADR 0014 "Sandbox backends: local limits the environment, Docker isolates" recording the CLI-not-SDK decision, the `docker` default, and the local adapter's limits. Update `docs/ARCHITECTURE.md` if it lists the tooling adapters.

## Testing Decisions

- Test external behavior through the `Sandbox` port and the `RunCommandTool` (the highest seam; the one that matters is the tool through the registry): output, exit code, timeout, truncation, scrubbed environment, working directory, validation errors. Do not test the argument list of private helpers.
- Local adapter tests run real harmless commands (`echo`, `pwd`, `env`, `sleep`, a loop that prints forever, a command that starts a background child) in a temporary Workspace, and assert the planted secret environment variable is absent, the child process is gone after a timeout, and output is bounded.
- Docker adapter tests inject a fake process runner (no Docker needed): assert the exact isolation flags, the mount, the kill-by-name on timeout, and error mapping. One optional integration test is skipped unless `docker` is available.
- Registry/composition test: `run_command` is registered, rated `high`, denied without an Approver, and `build_app` works with the default settings with no Docker installed.
- Settings tests: defaults, invalid backend and non-positive timeout rejected.
- Prior art: `tests/unit/test_file_tools.py` (Workspace in `tmp_path`), `tests/unit/test_web_fetch.py` or the SSRF tests (injected fakes, no network), `tests/unit/test_config.py`.
- `make check` passes; `june.tooling` coverage at least 80%.

## Out of Scope

Interactive or long-running sessions, a persistent shell between calls, installing packages, per-command network allowlists, GPU or volume options, running as the sandbox for sub-agents or MCP servers, a Tool-gate rule that inspects the command text, Windows support, and the sandbox escape test suite (P5.7).

## Further Notes

Linear: SHIP-341. Related: ADR 0011 (gates fail closed), ADR 0012 (tool definition and registry), ADR 0013 (SSRF-safe connection policy). Next in the stack: SHIP-342 (MCP client), SHIP-343 (sub-agents), SHIP-344 (gate coverage and escape tests).
