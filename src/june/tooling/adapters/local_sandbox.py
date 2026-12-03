"""Local sandbox: runs a shell command on the host with a limited environment.

This limits the environment only; it is NOT isolation. The command runs as the process user and
can reach anything that user can. Use the Docker sandbox to contain a hostile command.

Limits: scrubbed environment (fixed `PATH`, `HOME` = Workspace, `LANG`), Workspace as working
directory, stdin closed, timeout, output cap, and the whole process group killed on timeout.
"""

from collections.abc import Mapping
from pathlib import Path

from june.tooling.adapters.process_output import (
    DEFAULT_MAX_OUTPUT_BYTES,
    DEFAULT_TIMEOUT_SECONDS,
    ProcessRunner,
    run_process,
)
from june.tooling.ports import SandboxResult

SHELL = "/bin/sh"
SAFE_PATH = "/usr/local/bin:/usr/bin:/bin"
SAFE_LANG = "C.UTF-8"


def scrubbed_environment(workspace: Path) -> Mapping[str, str]:
    """The only environment a command gets; nothing is inherited from the process."""
    return {"PATH": SAFE_PATH, "HOME": str(workspace), "LANG": SAFE_LANG}


class LocalSandbox:
    """Run commands with `/bin/sh -c` in the Workspace under a scrubbed environment."""

    def __init__(
        self,
        workspace: Path,
        timeout_seconds: float = DEFAULT_TIMEOUT_SECONDS,
        max_output_bytes: int = DEFAULT_MAX_OUTPUT_BYTES,
        runner: ProcessRunner = run_process,
    ) -> None:
        self._workspace = workspace.resolve()
        self._timeout_seconds = timeout_seconds
        self._max_output_bytes = max_output_bytes
        self._runner = runner

    async def run(self, command: str) -> SandboxResult:
        return await self._runner(
            [SHELL, "-c", command],
            cwd=self._workspace,
            env=scrubbed_environment(self._workspace),
            timeout_seconds=self._timeout_seconds,
            max_output_bytes=self._max_output_bytes,
        )
