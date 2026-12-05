# ADR 0014: Sandbox backends: local limits the environment, Docker isolates

- Status: accepted

## Context
`run_command` hands the model a shell. Run on the host unrestricted, a prompt-injected model could read secrets from the environment, leave the Workspace, hang the process or flood the context. The `Sandbox` port (`tooling.ports`) hides how a command is run so the backend can be chosen by settings.

## Decision
- Two adapters implement `Sandbox`; `JUNE_SANDBOX_BACKEND` chooses, and the default is `docker`, so the weaker backend is an explicit choice.
- **Local** runs `/bin/sh -c` in the Workspace with an environment built from scratch (fixed `PATH`, `HOME` = Workspace, `LANG`), stdin closed, a timeout, an output cap read while streaming, and a new process group killed on timeout. It limits the environment only. It is not isolation: the command runs as the process user and can reach anything that user can.
- **Docker** runs each command in a fresh container: no network, all capabilities dropped, `no-new-privileges`, memory and process limits, a non-root user, nothing inherited from the environment, and only the Workspace mounted read-write (via `--mount type=bind`; a Workspace path containing a comma, quote or newline is refused with a `ConfigError`). The container is removed after the run and killed by name after a timeout or output overflow (killing the CLI client alone would not stop it); a failed kill is ignored so the result is still returned. The sandbox owns the timeout (`Sandbox.timeout_seconds`, set once from `JUNE_SANDBOX_TIMEOUT_SECONDS`); `run_command` reads it from the sandbox.
- Docker is driven through the `docker` command line, not a Docker SDK: no new dependency, and import-linter contract 5 (vendor SDKs stay in adapters) needs no change. Exit code 125 means the CLI itself failed (daemon down, bad image) and becomes a `ToolError` that names a safe reason (daemon not running or image not pullable) without echoing output, except after a timeout; any other code is the command's own and is returned.
- Both adapters share one helper for bounded process output and timeout handling (`tooling.adapters.process_output`). After killing the process group it drains the pipe (time-boxed) because asyncio does not report the exit while unread output is pending.
- `run_command` has Risk `high`: the Tool gate asks the Approver, and none configured means deny (ADR 0011). The Tool gate's protected-path logic covers file-write tools only, so it does not inspect command text.
- The agent builder builds the chosen sandbox without starting or checking anything, so `build_agent` works without Docker; a missing Docker surfaces as a `ToolError` on the first call.

## Consequences
With `docker`, a command cannot touch the host or the network, but can change or delete anything in the Workspace, including files under protected roots that sit inside it. With `local`, a command can do anything the process user can; use it only for a trusted setup. Gate coverage of `run_command` and sandbox escape tests are left to P5.7. A command that itself exits 125 is indistinguishable from a Docker failure. The first run pulls the image, which counts against the timeout.

## Alternatives considered
- A Docker SDK: new dependency and a vendor import to keep out of the core; the CLI does the same job.
- Only a local adapter with a denylist of commands: easy to bypass, and not isolation.
- Local as the default: unsafe by default.
