"""`run_command`: run one shell command in a Sandbox and report exit code and output.

The tool depends on the `Sandbox` port only. It validates the command and frames the result as a
fixed first line with the exit code, then the output, then a truncation or timeout note. Risk is
`high`, so every call goes through the Tool gate and the Approver.
"""

from collections.abc import Mapping
from typing import Any

from june.shared.errors import ToolError
from june.tooling.ports import RiskLevel, Sandbox, SandboxResult, ToolDefinition

MAX_COMMAND_CHARS = 4000
TOOL_NAME = "run_command"


class RunCommandTool:
    """Run a shell command in the Workspace through a Sandbox."""

    risk: RiskLevel = "high"

    def __init__(self, sandbox: Sandbox, timeout_seconds: float) -> None:
        self._sandbox = sandbox
        self._timeout_seconds = timeout_seconds
        self.definition = ToolDefinition(
            name=TOOL_NAME,
            description=(
                "Run a shell command in the workspace and return its exit code and output "
                "(stdout and stderr combined). No network, no input; long output is cut off "
                "and long-running commands are killed."
            ),
            parameters={
                "type": "object",
                "properties": {
                    "command": {"type": "string", "description": "The shell command to run."}
                },
                "required": ["command"],
                "additionalProperties": False,
            },
        )

    async def run(self, arguments: Mapping[str, Any]) -> str:
        command = _validated_command(arguments.get("command"))
        return self._frame(await self._sandbox.run(command))

    def _frame(self, result: SandboxResult) -> str:
        text = f"exit code: {result.exit_code}\n{result.output}"
        if result.truncated:
            text += "\n[output truncated]"
        if result.timed_out:
            text += f"\n[timed out after {self._timeout_seconds:g} s]"
        return text


def _validated_command(value: object) -> str:
    if not isinstance(value, str):
        raise ToolError(f"{TOOL_NAME}: argument 'command' must be a string")
    if not value.strip():
        raise ToolError(f"{TOOL_NAME}: command is blank")
    if "\0" in value:
        raise ToolError(f"{TOOL_NAME}: command contains a NUL byte")
    if len(value) > MAX_COMMAND_CHARS:
        raise ToolError(f"{TOOL_NAME}: command is too long (limit {MAX_COMMAND_CHARS} characters)")
    return value
