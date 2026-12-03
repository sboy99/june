"""Ports (interfaces) of the tooling module."""

from collections.abc import Mapping
from dataclasses import dataclass, field
from types import MappingProxyType
from typing import Any, Literal, Protocol

# Structurally identical to `safety.ports.RiskLevel`; siblings cannot import each other.
RiskLevel = Literal["low", "medium", "high"]


@dataclass(frozen=True)
class ToolDefinition:
    """What a tool is called, what it does, and the JSON schema of its arguments."""

    name: str
    description: str
    parameters: Mapping[str, Any] = field(default_factory=dict)

    def __post_init__(self) -> None:
        object.__setattr__(self, "parameters", MappingProxyType(dict(self.parameters)))


class Tool(Protocol):
    """Port: one capability the model may call.

    Contract every implementation must meet:

    - `definition` describes the tool; `risk` rates its danger.
    - `run` receives arguments already validated against `definition.parameters`
      and returns text for the model.
    - Expected failures raise an `AgentError` subclass (`ToolError`, ...).
    - Error text never contains secrets.
    """

    definition: ToolDefinition
    risk: RiskLevel

    async def run(self, arguments: Mapping[str, Any]) -> str: ...


@dataclass(frozen=True)
class SandboxResult:
    """What one sandboxed command produced: exit code and merged stdout and stderr text."""

    exit_code: int
    output: str
    truncated: bool = False
    timed_out: bool = False


class Sandbox(Protocol):
    """Port: runs one shell command with the Workspace as working directory.

    Contract every implementation must meet:

    - `run` returns a `SandboxResult`; a non-zero exit code is a result, not an error.
    - `timeout_seconds` is the command time limit: the single source of truth, also reported to
      the model when a command times out.
    - Limits (timeout, output cap) are set at construction; a timeout kills the command and
      everything it started, and sets `timed_out`; output past the cap is dropped and sets
      `truncated`.
    - A command that cannot be started raises `ToolError`; the text never contains command output.
    """

    timeout_seconds: float

    async def run(self, command: str) -> SandboxResult: ...


class McpTransport(Protocol):
    """Port: McpTransport. Stub until the first adapter lands."""


class SubAgentRunner(Protocol):
    """Port: SubAgentRunner. Stub until the first adapter lands."""
