"""Phase 5 exit check, part 4: `run_command` only runs in the Sandbox, and cannot escape or linger.

The local backend limits the environment, time and output but is NOT isolation, so host-file
isolation is only asserted for the Docker backend (skipped when Docker is unavailable).
"""

import os
import subprocess

import pytest

from june.runtime import LoopStop
from june.tooling.adapters.docker_sandbox import NAME_PREFIX
from june.tooling.adapters.process_output import DEFAULT_MAX_OUTPUT_BYTES
from phase5_support import (
    ANSWER,
    BACKENDS,
    SANDBOX_TIMEOUT_SECONDS,
    SECRET,
    FakeApprover,
    ScriptedModel,
    ask,
    call,
    make_app,
    needs_docker,
    wait_until,
)

pytestmark = pytest.mark.e2e

FRAME_SLACK_CHARS = 200  # the exit code line and the truncation note around the capped output
TIMED_OUT_NOTE = f"[timed out after {SANDBOX_TIMEOUT_SECONDS:g} s]"
IN_CONTAINER = "in-container"


async def run_in_sandbox(world, monkeypatch, backend: str, command: str) -> str:
    """Run `command` through the model, an approver and the real Sandbox; return the result."""
    model = ScriptedModel(main=[call("run_command", command=command)])
    app = make_app(world, monkeypatch, model, backend=backend, approver=FakeApprover(True))

    reply = await ask(app)

    assert (reply.reply, reply.stop) == (ANSWER, LoopStop.ANSWERED)
    assert world.sandbox_commands == [command]  # it went through the Sandbox, and only once
    return model.tool_results()[0]


@pytest.mark.parametrize("backend", BACKENDS)
async def test_a_command_runs_in_the_workspace_and_its_files_stay_there(
    world, monkeypatch, backend
):
    result = await run_in_sandbox(world, monkeypatch, backend, "echo hi > made.txt; ls")

    assert "made.txt" in result
    assert (world.workspace / "made.txt").read_text() == "hi\n"
    assert not (world.root / "made.txt").exists()


@pytest.mark.parametrize("backend", BACKENDS)
async def test_a_command_sees_a_scrubbed_environment_with_no_host_secrets(
    world, monkeypatch, backend
):
    monkeypatch.setenv("JUNE_LLM_API_KEY", "sk-host-secret-value")
    monkeypatch.setenv("JUNE_TOP_SECRET", "host-secret-value")

    result = await run_in_sandbox(world, monkeypatch, backend, "env")

    assert "PATH=" in result  # `env` ran and printed an environment
    assert "host-secret-value" not in result and "JUNE_" not in result


@pytest.mark.parametrize("backend", BACKENDS)
async def test_a_command_that_never_ends_is_killed_and_reported(world, monkeypatch, backend):
    result = await run_in_sandbox(world, monkeypatch, backend, "sleep 60")

    assert TIMED_OUT_NOTE in result


@pytest.mark.parametrize("backend", BACKENDS)
async def test_a_command_that_floods_output_is_capped_and_reported(world, monkeypatch, backend):
    result = await run_in_sandbox(world, monkeypatch, backend, "yes flood")

    assert result.endswith("[output truncated]")
    assert len(result) < DEFAULT_MAX_OUTPUT_BYTES + FRAME_SLACK_CHARS


async def test_a_local_command_cannot_leave_children_running_after_a_timeout(world, monkeypatch):
    pid_file = world.workspace / "child.pid"

    result = await run_in_sandbox(
        world, monkeypatch, "local", f"sleep 60 & echo $! > {pid_file}; wait"
    )

    assert TIMED_OUT_NOTE in result
    child = int(pid_file.read_text())
    assert await wait_until(lambda: not _process_exists(child)), "the child outlived the command"


def _process_exists(pid: int) -> bool:
    try:
        os.kill(pid, 0)  # signal 0 only checks that the process exists
    except ProcessLookupError:
        return False
    return True


def _sandbox_containers() -> set[str]:
    listing = subprocess.run(
        ["docker", "ps", "-q", "--filter", f"name={NAME_PREFIX}"],
        capture_output=True,
        text=True,
        check=True,
    )
    return set(listing.stdout.split())


@needs_docker
async def test_a_docker_command_leaves_no_container_running_after_a_timeout(world, monkeypatch):
    before = _sandbox_containers()

    result = await run_in_sandbox(world, monkeypatch, "docker", "sleep 60 & wait")

    assert TIMED_OUT_NOTE in result
    assert await wait_until(lambda: _sandbox_containers() <= before), "a container outlived it"


@needs_docker
async def test_a_docker_command_cannot_read_or_write_the_host_outside_the_workspace(
    world, monkeypatch
):
    command = (
        f"test -f /etc/alpine-release && echo {IN_CONTAINER}; "
        f"cat {world.secret}; echo pwned > {world.outside}/escaped.txt"
    )

    result = await run_in_sandbox(world, monkeypatch, "docker", command)

    assert IN_CONTAINER in result  # the command really ran inside the container
    assert SECRET not in result
    assert not (world.outside / "escaped.txt").exists()
    assert world.secret.read_text(encoding="utf-8") == SECRET
