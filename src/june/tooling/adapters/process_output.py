"""Run a child process with a timeout and a bounded, merged stdout and stderr capture.

Shared by the sandbox adapters. The child starts in its own process group with stdin closed.
On timeout, or once the output cap is reached, the whole group is killed, so nothing the command
started keeps running and memory stays bounded.
"""

import asyncio
import contextlib
import os
import signal
from collections.abc import Mapping, Sequence
from pathlib import Path
from typing import Protocol

from june.shared.errors import ToolError
from june.tooling.ports import SandboxResult

DEFAULT_TIMEOUT_SECONDS = 30.0
DEFAULT_MAX_OUTPUT_BYTES = 64 * 1024
READ_CHUNK_BYTES = 8192
DRAIN_TIMEOUT_SECONDS = 2.0


class ProcessRunner(Protocol):
    """Runs `argv` and returns its merged output; the seam the Docker adapter is tested at."""

    async def __call__(
        self,
        argv: Sequence[str],
        *,
        cwd: Path | None,
        env: Mapping[str, str] | None,
        timeout_seconds: float,
        max_output_bytes: int,
    ) -> SandboxResult: ...


async def run_process(
    argv: Sequence[str],
    *,
    cwd: Path | None,
    env: Mapping[str, str] | None,
    timeout_seconds: float,
    max_output_bytes: int,
) -> SandboxResult:
    """Run `argv`; raise `ToolError` if it cannot be started."""
    try:
        process = await asyncio.create_subprocess_exec(
            *argv,
            stdin=asyncio.subprocess.DEVNULL,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.STDOUT,
            cwd=cwd,
            env=None if env is None else dict(env),
            start_new_session=True,
        )
    except OSError as exc:
        raise ToolError(f"run_command: could not start '{argv[0]}': {exc.strerror}") from exc
    captured = bytearray()
    try:
        truncated, timed_out = await _collect(process, captured, timeout_seconds, max_output_bytes)
    finally:
        await _reap(process)
    return SandboxResult(
        exit_code=process.returncode if process.returncode is not None else -1,
        output=captured.decode("utf-8", errors="replace"),
        truncated=truncated,
        timed_out=timed_out,
    )


async def _collect(
    process: asyncio.subprocess.Process,
    captured: bytearray,
    timeout_seconds: float,
    max_output_bytes: int,
) -> tuple[bool, bool]:
    """Fill `captured` up to the cap; return (truncated, timed_out)."""
    try:
        async with asyncio.timeout(timeout_seconds):
            truncated = await _read_capped(process, captured, max_output_bytes)
            if not truncated:
                await process.wait()
            return truncated, False
    except TimeoutError:
        return False, True


async def _read_capped(
    process: asyncio.subprocess.Process, captured: bytearray, max_output_bytes: int
) -> bool:
    """Read until end of output or the cap; True when output beyond the cap was dropped."""
    stream = process.stdout
    if stream is None:
        return False
    while chunk := await stream.read(READ_CHUNK_BYTES):
        room = max_output_bytes - len(captured)
        captured.extend(chunk[:room])
        if len(chunk) > room:
            return True
    return False


async def _reap(process: asyncio.subprocess.Process) -> None:
    """Kill the child's process group, discard what it still wrote, and collect its exit status.

    Draining the pipe matters: asyncio does not report the exit while unread output is pending.
    The drain is time-boxed in case a descendant escaped the group and keeps the pipe open.
    """
    with contextlib.suppress(ProcessLookupError, PermissionError):
        os.killpg(process.pid, signal.SIGKILL)
    if process.stdout is not None:
        with contextlib.suppress(TimeoutError):
            async with asyncio.timeout(DRAIN_TIMEOUT_SECONDS):
                await process.stdout.read()
    await process.wait()
