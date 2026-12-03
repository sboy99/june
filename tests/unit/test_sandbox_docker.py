"""Docker sandbox: a fake process runner stands in for the docker command line."""

import shutil
from pathlib import Path

import pytest

from june.shared.errors import ToolError
from june.tooling import SandboxResult
from june.tooling.adapters.docker_sandbox import DockerSandbox
from june.tooling.adapters.process_output import run_process

pytestmark = pytest.mark.unit

IMAGE = "python:3.12-slim"


class FakeRunner:
    def __init__(self, *results: SandboxResult) -> None:
        self._results = list(results)
        self.calls: list[tuple[list[str], dict]] = []

    async def __call__(self, argv, **kwargs):
        self.calls.append((list(argv), kwargs))
        return self._results.pop(0)


def ok(output: str = "") -> SandboxResult:
    return SandboxResult(exit_code=0, output=output)


def sandbox(workspace: Path, runner: FakeRunner, **kwargs) -> DockerSandbox:
    return DockerSandbox(workspace, image=IMAGE, runner=runner, user="1000:1000", **kwargs)


def flag_value(argv: list[str], flag: str) -> str:
    return argv[argv.index(flag) + 1]


async def test_returns_the_runner_result(tmp_path):
    runner = FakeRunner(ok("hello\n"))

    result = await sandbox(tmp_path, runner).run("echo hello")

    assert result == ok("hello\n")


async def test_runs_one_isolated_container(tmp_path):
    runner = FakeRunner(ok())

    await sandbox(tmp_path, runner).run("ls -la")

    argv, _ = runner.calls[0]
    assert argv[:3] == ["docker", "run", "--rm"]
    assert flag_value(argv, "--network") == "none"
    assert flag_value(argv, "--cap-drop") == "ALL"
    assert flag_value(argv, "--security-opt") == "no-new-privileges"
    assert flag_value(argv, "--user") == "1000:1000"
    assert flag_value(argv, "--memory")
    assert flag_value(argv, "--pids-limit")
    assert flag_value(argv, "-v") == f"{tmp_path.resolve()}:/workspace"
    assert flag_value(argv, "-w") == "/workspace"
    assert argv[-4:] == [IMAGE, "sh", "-c", "ls -la"]


async def test_only_the_workspace_is_mounted(tmp_path):
    runner = FakeRunner(ok())

    await sandbox(tmp_path, runner).run("true")

    argv, _ = runner.calls[0]
    assert argv.count("-v") == 1
    assert "-e" not in argv and "--env" not in argv


async def test_limits_are_passed_to_the_runner(tmp_path):
    runner = FakeRunner(ok())

    await sandbox(tmp_path, runner, timeout_seconds=7.0, max_output_bytes=123).run("true")

    _, kwargs = runner.calls[0]
    assert (kwargs["timeout_seconds"], kwargs["max_output_bytes"]) == (7.0, 123)


async def test_timeout_kills_the_container_by_name(tmp_path):
    timed_out = SandboxResult(exit_code=-9, output="", timed_out=True)
    runner = FakeRunner(timed_out, ok())

    result = await sandbox(tmp_path, runner).run("sleep 99")

    assert result.timed_out
    run_argv, _ = runner.calls[0]
    kill_argv, _ = runner.calls[1]
    assert kill_argv == ["docker", "kill", flag_value(run_argv, "--name")]


async def test_truncated_output_also_kills_the_container(tmp_path):
    runner = FakeRunner(SandboxResult(exit_code=-9, output="x", truncated=True), ok())

    await sandbox(tmp_path, runner).run("yes")

    assert runner.calls[1][0][:2] == ["docker", "kill"]


async def test_each_run_uses_a_fresh_container_name(tmp_path):
    runner = FakeRunner(ok(), ok())
    docker = sandbox(tmp_path, runner)

    await docker.run("true")
    await docker.run("true")

    names = {flag_value(argv, "--name") for argv, _ in runner.calls}
    assert len(names) == 2


async def test_command_exit_code_is_passed_through(tmp_path):
    runner = FakeRunner(SandboxResult(exit_code=3, output="bad"))

    result = await sandbox(tmp_path, runner).run("exit 3")

    assert result.exit_code == 3


async def test_docker_failure_exit_code_is_a_tool_error_without_output(tmp_path):
    runner = FakeRunner(SandboxResult(exit_code=125, output="daemon says secret-detail"))

    with pytest.raises(ToolError) as caught:
        await sandbox(tmp_path, runner).run("true")

    assert "secret-detail" not in str(caught.value)
    assert "docker" in str(caught.value)


async def test_missing_docker_binary_is_a_tool_error(tmp_path, monkeypatch):
    monkeypatch.setenv("PATH", str(tmp_path))
    docker = DockerSandbox(tmp_path, image=IMAGE, user="1000:1000")

    with pytest.raises(ToolError) as caught:
        await docker.run("echo secret-output")

    assert "could not start" in str(caught.value)
    assert "secret-output" not in str(caught.value)


@pytest.mark.skipif(shutil.which("docker") is None, reason="docker is not installed")
async def test_real_docker_runs_a_command_without_network(tmp_path):
    docker = DockerSandbox(tmp_path, image="alpine:3", runner=run_process, timeout_seconds=120)

    result = await docker.run("echo hi; ls /sys/class/net | grep -c eth; touch made-in-container")

    assert result.output.endswith("hi\n0\n")
    assert (tmp_path / "made-in-container").exists()
