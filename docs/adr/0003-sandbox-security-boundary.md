# The Sandbox is the security boundary for Tool side effects

Tool calls that touch files or run commands execute inside a per-Session Docker container (`DockerSandbox`), never on the host. The container has no network (`--network=none`), a read-only root, a tmpfs `/tmp`, CPU, memory and pid limits, all capabilities dropped, and only the Session's workspace (`.june/data/workspaces/<user_id>/<session_id>/`) mounted at `/work`. `.june/data/june.db` is never mounted. The container is created on the Session's first Tool call, removed after `JUNE_SANDBOX_IDLE_MS` of inactivity and on shutdown; the workspace stays until deleted.

Gate 2 (the Tool call gate) patterns, and the file tools' `/work` path checks, only reduce noise: they stop obvious mistakes before a call runs. They are not a defense, because a model-written shell command can be obfuscated past any pattern. If every Gate 2 rule were removed, a hostile command could still do no more than the container allows.

The runtime is configurable (`JUNE_SANDBOX_RUNTIME`): plain Docker on a Mac, gVisor (`runsc`) when deployed. A timed-out command removes its container, since that is the only reliable way to kill it. `FakeSandbox` (in-memory filesystem, scripted `exec`) replaces Docker in unit tests and every hard Eval.

We chose this over host execution behind an allowlist (not a boundary) and over a long-lived shared container (no isolation between Sessions). Consequence: Docker must be available wherever the API runs; a missing image or daemon fails the Tool call with a safe error, not the Turn.
