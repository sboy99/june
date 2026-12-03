"""Docker sandbox: runs each command in a fresh, locked-down container via the `docker` CLI.

The CLI is used instead of a Docker SDK so no dependency is added. Each run gets: no network, all
capabilities dropped, `no-new-privileges`, memory and process limits, a non-root user, no inherited
environment, and only the Workspace mounted (read-write) at the container working directory. The
container is removed after the run (`--rm`) and killed by name after a timeout or output overflow,
because killing the CLI client alone would leave the container running.
"""

import contextlib
import os
import uuid
from pathlib import Path

from june.shared.errors import ConfigError, ToolError
from june.tooling.adapters.process_output import (
    DEFAULT_MAX_OUTPUT_BYTES,
    ProcessRunner,
    run_process,
)
from june.tooling.ports import SandboxResult

DOCKER = "docker"
CONTAINER_WORKDIR = "/workspace"
MEMORY_LIMIT = "512m"
PIDS_LIMIT = 128
NOBODY_USER = "65534:65534"
DOCKER_FAILURE_EXIT_CODE = 125
KILL_TIMEOUT_SECONDS = 10.0
KILL_OUTPUT_BYTES = 4096
NAME_PREFIX = "june-sandbox-"
UNMOUNTABLE_PATH_CHARS = frozenset(',"\n\r')  # would split or break the --mount option value
DOCKER_FAILURE_MESSAGE = (
    "run_command: docker could not run the container "
    "(check that the docker daemon is running and the image can be pulled)"
)

# Isolation flags applied to every container.
NO_NETWORK = ("--network", "none")
DROP_ALL_CAPABILITIES = ("--cap-drop", "ALL")
NO_NEW_PRIVILEGES = ("--security-opt", "no-new-privileges")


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
        timeout_seconds: float,
        max_output_bytes: int = DEFAULT_MAX_OUTPUT_BYTES,
        runner: ProcessRunner = run_process,
        user: str | None = None,
    ) -> None:
        self._workspace = workspace.resolve()
        if UNMOUNTABLE_PATH_CHARS.intersection(str(self._workspace)):
            raise ConfigError(
                "sandbox workspace path cannot be mounted (contains a comma, quote or newline): "
                f"{self._workspace!r}"
            )
        self._image = image
        self.timeout_seconds = timeout_seconds
        self._max_output_bytes = max_output_bytes
        self._runner = runner
        self._user = user or default_user()

    async def run(self, command: str) -> SandboxResult:
        name = f"{NAME_PREFIX}{uuid.uuid4().hex}"
        result = await self._runner(
            self._run_argv(name, command),
            cwd=None,
            env=None,
            timeout_seconds=self.timeout_seconds,
            max_output_bytes=self._max_output_bytes,
        )
        if result.timed_out or result.truncated:
            await self._kill(name)
        if result.exit_code == DOCKER_FAILURE_EXIT_CODE and not result.timed_out:
            raise ToolError(DOCKER_FAILURE_MESSAGE)
        return result

    def _run_argv(self, name: str, command: str) -> list[str]:
        return [
            DOCKER, "run", "--rm", "--name", name,
            *NO_NETWORK,
            *DROP_ALL_CAPABILITIES,
            *NO_NEW_PRIVILEGES,
            "--memory", MEMORY_LIMIT,
            "--pids-limit", str(PIDS_LIMIT),
            "--user", self._user,
            "--mount", f"type=bind,src={self._workspace},dst={CONTAINER_WORKDIR}",
            "-w", CONTAINER_WORKDIR,
            self._image, "sh", "-c", command,
        ]  # fmt: skip

    async def _kill(self, name: str) -> None:
        """Best effort: a failed kill must not hide the run's result."""
        with contextlib.suppress(ToolError):
            await self._kill_container(name)

    async def _kill_container(self, name: str) -> None:
        await self._runner(
            [DOCKER, "kill", name],
            cwd=None,
            env=None,
            timeout_seconds=KILL_TIMEOUT_SECONDS,
            max_output_bytes=KILL_OUTPUT_BYTES,
        )
