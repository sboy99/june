"""Docker sandbox: a fake process runner stands in for the docker command line."""

import shutil
from pathlib import Path

import pytest

from june.shared.errors import ConfigError, ToolError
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
    kwargs.setdefault("timeout_seconds", 30.0)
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
    assert flag_value(argv, "--mount") == f"type=bind,src={tmp_path.resolve()},dst=/workspace"
    assert flag_value(argv, "-w") == "/workspace"
    assert argv[-4:] == [IMAGE, "sh", "-c", "ls -la"]


async def test_colon_in_the_workspace_path_is_mounted_intact(tmp_path):
    runner = FakeRunner(ok())

    await sandbox(tmp_path / "a:b", runner).run("true")

    assert f"src={tmp_path.resolve() / 'a:b'}," in flag_value(runner.calls[0][0], "--mount")


async def test_only_the_workspace_is_mounted(tmp_path):
    runner = FakeRunner(ok())

    await sandbox(tmp_path, runner).run("true")

    argv, _ = runner.calls[0]
    assert argv.count("--mount") == 1 and "-v" not in argv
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


async def test_docker_failure_message_names_a_safe_reason(tmp_path):
    runner = FakeRunner(SandboxResult(exit_code=125, output="daemon says secret-detail"))

    with pytest.raises(ToolError) as caught:
        await sandbox(tmp_path, runner).run("true")

    message = str(caught.value)
    assert "daemon is running" in message and "image can be pulled" in message


async def test_exit_125_after_a_timeout_is_a_result_not_an_error(tmp_path):
    timed_out = SandboxResult(exit_code=125, output="", timed_out=True)
    runner = FakeRunner(timed_out, ok())

    result = await sandbox(tmp_path, runner).run("sleep 99")

    assert result.timed_out


async def test_failing_kill_still_returns_the_timed_out_result(tmp_path):
    timed_out = SandboxResult(exit_code=-9, output="", timed_out=True)
    runner = FakeRunner(timed_out, SandboxResult(exit_code=1, output="no such container"))

    result = await sandbox(tmp_path, runner).run("sleep 99")

    assert result == timed_out


async def test_kill_that_cannot_start_does_not_hide_the_timed_out_result(tmp_path):
    timed_out = SandboxResult(exit_code=-9, output="", timed_out=True)

    class KillCannotStart(FakeRunner):
        async def __call__(self, argv, **kwargs):
            if argv[1] == "kill":
                raise ToolError("run_command: could not start 'docker'")
            return await super().__call__(argv, **kwargs)

    result = await sandbox(tmp_path, KillCannotStart(timed_out)).run("sleep 99")

    assert result == timed_out


@pytest.mark.parametrize("name", ["a,b", 'a"b', "a\nb"])
def test_workspace_path_that_breaks_the_mount_is_refused(tmp_path, name):
    with pytest.raises(ConfigError) as caught:
        sandbox(tmp_path / name, FakeRunner())

    assert "workspace path" in str(caught.value)


def test_exposes_its_timeout_limit(tmp_path):
    assert sandbox(tmp_path, FakeRunner(), timeout_seconds=9.0).timeout_seconds == 9.0


async def test_missing_docker_binary_is_a_tool_error(tmp_path, monkeypatch):
    monkeypatch.setenv("PATH", str(tmp_path))
    docker = DockerSandbox(tmp_path, image=IMAGE, timeout_seconds=30.0, user="1000:1000")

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
