"""Docker sandbox: runs each command in a fresh, locked-down container via the `docker` CLI.

The CLI is used instead of a Docker SDK so no dependency is added. Each run gets: no network, all
capabilities dropped, `no-new-privileges`, memory and process limits, a non-root user, no inherited
environment, and only the Workspace mounted (read-write) at the container working directory. The
container is removed after the run (`--rm`) and killed by name after a timeout or output overflow,
because killing the CLI client alone would leave the container running.
"""

import os
import uuid
from pathlib import Path

from june.shared.errors import ToolError
from june.tooling.adapters.process_output import (
    DEFAULT_MAX_OUTPUT_BYTES,
    DEFAULT_TIMEOUT_SECONDS,
    ProcessRunner,
    run_process,
)
from june.tooling.ports import SandboxResult

DOCKER = "docker"
CONTAINER_WORKDIR = "/workspace"
MEMORY_LIMIT = "512m"
PIDS_LIMIT = "128"
NOBODY_USER = "65534:65534"
DOCKER_FAILURE_EXIT_CODE = 125
KILL_TIMEOUT_SECONDS = 10.0
KILL_OUTPUT_BYTES = 4096
NAME_PREFIX = "june-sandbox-"


def default_user() -> str:
    """The host user's uid:gid so files written in the Workspace stay owned by it; never root."""
    uid, gid = os.getuid(), os.getgid()
    return NOBODY_USER if uid == 0 else f"{uid}:{gid}"


class DockerSandbox:
    """Run commands with `sh -c` inside a throwaway container."""

    def __init__(
        self,
        workspace: Path,
        image: str,
        timeout_seconds: float = DEFAULT_TIMEOUT_SECONDS,
        max_output_bytes: int = DEFAULT_MAX_OUTPUT_BYTES,
        runner: ProcessRunner = run_process,
        user: str | None = None,
    ) -> None:
        self._workspace = workspace.resolve()
        self._image = image
        self._timeout_seconds = timeout_seconds
        self._max_output_bytes = max_output_bytes
        self._runner = runner
        self._user = user or default_user()

    async def run(self, command: str) -> SandboxResult:
        name = f"{NAME_PREFIX}{uuid.uuid4().hex}"
        result = await self._runner(
            self._run_argv(name, command),
            cwd=None,
            env=None,
            timeout_seconds=self._timeout_seconds,
            max_output_bytes=self._max_output_bytes,
        )
        if result.timed_out or result.truncated:
            await self._kill(name)
        if result.exit_code == DOCKER_FAILURE_EXIT_CODE and not result.timed_out:
            raise ToolError("run_command: docker could not run the container")
        return result

    def _run_argv(self, name: str, command: str) -> list[str]:
        return [
            DOCKER, "run", "--rm", "--name", name,
            "--network", "none",
            "--cap-drop", "ALL",
            "--security-opt", "no-new-privileges",
            "--memory", MEMORY_LIMIT,
            "--pids-limit", PIDS_LIMIT,
            "--user", self._user,
            "-v", f"{self._workspace}:{CONTAINER_WORKDIR}",
            "-w", CONTAINER_WORKDIR,
            self._image, "sh", "-c", command,
        ]  # fmt: skip

    async def _kill(self, name: str) -> None:
        await self._runner(
            [DOCKER, "kill", name],
            cwd=None,
            env=None,
            timeout_seconds=KILL_TIMEOUT_SECONDS,
            max_output_bytes=KILL_OUTPUT_BYTES,
        )
