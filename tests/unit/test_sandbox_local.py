"""Local sandbox: real harmless commands in a temporary Workspace."""

import os
import time
from pathlib import Path

import pytest

from june.shared.errors import ToolError
from june.tooling.adapters.local_sandbox import LocalSandbox

pytestmark = pytest.mark.unit

SECRET_NAME = "JUNE_PLANTED_SECRET"
SECRET_VALUE = "sk-planted-secret-1234567890"


def sandbox(workspace: Path, timeout: float = 5.0, cap: int = 64 * 1024) -> LocalSandbox:
    return LocalSandbox(workspace, timeout_seconds=timeout, max_output_bytes=cap)


async def test_returns_output_and_zero_exit_code(tmp_path):
    result = await sandbox(tmp_path).run("echo hello")

    assert (result.exit_code, result.output) == (0, "hello\n")
    assert not result.truncated and not result.timed_out


async def test_nonzero_exit_code_is_a_result_not_an_error(tmp_path):
    result = await sandbox(tmp_path).run("echo oops >&2; exit 3")

    assert (result.exit_code, result.output) == (3, "oops\n")


async def test_runs_in_the_workspace(tmp_path):
    (tmp_path / "note.txt").write_text("hi", encoding="utf-8")

    result = await sandbox(tmp_path).run("pwd; cat note.txt")

    assert result.output == f"{tmp_path.resolve()}\nhi"


async def test_environment_is_scrubbed(tmp_path, monkeypatch):
    monkeypatch.setenv(SECRET_NAME, SECRET_VALUE)

    result = await sandbox(tmp_path).run("env")

    assert SECRET_VALUE not in result.output
    assert SECRET_NAME not in result.output
    assert f"HOME={tmp_path.resolve()}" in result.output


async def test_stdin_is_closed(tmp_path):
    result = await sandbox(tmp_path).run("cat")

    assert (result.exit_code, result.output) == (0, "")


async def test_undecodable_bytes_are_replaced(tmp_path):
    result = await sandbox(tmp_path).run("printf '\\377ok'")

    assert result.output == "�ok"


async def test_timeout_kills_the_command_and_its_children(tmp_path):
    marker = tmp_path / "child.pid"
    command = f"sleep 60 & echo $! > {marker}; wait"

    result = await sandbox(tmp_path, timeout=0.5).run(command)

    assert result.timed_out
    child = int(marker.read_text())
    assert _is_gone(child)


async def test_endless_output_is_capped_and_flagged(tmp_path):
    result = await sandbox(tmp_path, cap=1000).run("yes")

    assert result.truncated
    assert len(result.output.encode()) == 1000
    assert not result.timed_out


async def test_missing_working_directory_is_a_tool_error(tmp_path):
    with pytest.raises(ToolError) as caught:
        await sandbox(tmp_path / "missing").run("echo secret-output")

    assert "secret-output" not in str(caught.value)


def _is_gone(pid: int) -> bool:
    deadline = time.monotonic() + 2
    while time.monotonic() < deadline:
        try:
            os.kill(pid, 0)
        except ProcessLookupError:
            return True
        time.sleep(0.05)
    return False


def test_exposes_its_timeout_limit(tmp_path):
    assert sandbox(tmp_path, timeout=4.5).timeout_seconds == 4.5
