"""run_command tool: validation, output framing, and the gate and registry around it."""

import pytest

from june.llm import ToolCall
from june.runtime import GatedToolRunner
from june.runtime.adapters.registry_tool_runner import RegistryToolRunner
from june.safety import ProtectedPaths, ToolGate
from june.shared.errors import SafetyDenied, ToolError
from june.tooling import SandboxResult
from june.tooling.adapters.in_memory_registry import InMemoryToolRegistry
from june.tooling.application.tools.run_command import MAX_COMMAND_CHARS, RunCommandTool

pytestmark = pytest.mark.unit

TIMEOUT = 30.0


class FakeSandbox:
    def __init__(self, result: SandboxResult, timeout_seconds: float = TIMEOUT) -> None:
        self.result = result
        self.timeout_seconds = timeout_seconds
        self.commands: list[str] = []

    async def run(self, command: str) -> SandboxResult:
        self.commands.append(command)
        return self.result


def tool(
    result: SandboxResult | None = None, timeout_seconds: float = TIMEOUT
) -> tuple[RunCommandTool, FakeSandbox]:
    sandbox = FakeSandbox(result or SandboxResult(exit_code=0, output="hi\n"), timeout_seconds)
    return RunCommandTool(sandbox), sandbox


def test_is_named_run_command_and_rated_high():
    run_command, _ = tool()

    assert run_command.definition.name == "run_command"
    assert run_command.risk == "high"


async def test_frames_exit_code_then_output():
    run_command, sandbox = tool()

    text = await run_command.run({"command": "echo hi"})

    assert text == "exit code: 0\nhi\n"
    assert sandbox.commands == ["echo hi"]


async def test_nonzero_exit_code_is_returned_not_raised():
    run_command, _ = tool(SandboxResult(exit_code=2, output="boom\n"))

    assert await run_command.run({"command": "false"}) == "exit code: 2\nboom\n"


async def test_truncation_is_announced():
    run_command, _ = tool(SandboxResult(exit_code=-9, output="abc", truncated=True))

    text = await run_command.run({"command": "yes"})

    assert text.splitlines()[0] == "exit code: -9"
    assert text.endswith("\n[output truncated]")


async def test_timeout_is_reported_with_the_limit():
    run_command, _ = tool(SandboxResult(exit_code=-9, output="part", timed_out=True))

    text = await run_command.run({"command": "sleep 99"})

    assert text.endswith("\n[timed out after 30 s]")
    assert "part" in text


async def test_timeout_note_uses_the_sandbox_limit():
    run_command, _ = tool(SandboxResult(exit_code=-9, output="", timed_out=True), 7.0)

    text = await run_command.run({"command": "sleep 99"})

    assert text.endswith("\n[timed out after 7 s]")


@pytest.mark.parametrize(
    "arguments",
    [
        {},
        {"command": 5},
        {"command": ""},
        {"command": "   \n"},
        {"command": "echo a\0b"},
        {"command": "x" * (MAX_COMMAND_CHARS + 1)},
    ],
)
async def test_invalid_commands_are_refused_without_running(arguments):
    run_command, sandbox = tool()

    with pytest.raises(ToolError):
        await run_command.run(arguments)

    assert sandbox.commands == []


async def test_command_at_the_length_cap_is_accepted():
    run_command, sandbox = tool()

    await run_command.run({"command": "x" * MAX_COMMAND_CHARS})

    assert len(sandbox.commands) == 1


class FakeApprover:
    def __init__(self, answer: bool) -> None:
        self.answer = answer
        self.asked: list[str] = []

    async def approve(self, tool, arguments) -> bool:
        self.asked.append(tool)
        return self.answer


def gated(approver):
    run_command, sandbox = tool()
    registry = InMemoryToolRegistry([run_command])
    gate = ToolGate(registry.risks, approver, protected=ProtectedPaths(".", ()))
    return GatedToolRunner(RegistryToolRunner(registry), gate), sandbox, registry


async def test_gate_denies_without_an_approver():
    runner, sandbox, registry = gated(None)

    with pytest.raises(SafetyDenied):
        await runner.run(ToolCall("1", "run_command", {"command": "ls"}))

    assert sandbox.commands == []
    assert dict(registry.risks) == {"run_command": "high"}


async def test_gate_asks_the_approver_and_runs_when_approved():
    approver = FakeApprover(True)
    runner, sandbox, _ = gated(approver)

    result = await runner.run(ToolCall("1", "run_command", {"command": "ls"}))

    assert approver.asked == ["run_command"]
    assert sandbox.commands == ["ls"]
    assert result.content == "exit code: 0\nhi\n"
