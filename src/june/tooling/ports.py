"""Ports (interfaces) of the tooling module."""

from collections.abc import Iterable, Mapping, Sequence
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


class ToolRegistry(Protocol):
    """Port: a read-only collection of tools, looked up by name.

    Contract every implementation must meet:

    - Tool names are unique and not blank; construction (or loading) fails with `ValueError`
      otherwise.
    - `get` returns the tool, or `None` for an unknown name.
    - `definitions` and `risks` cover every tool; `risks` is keyed by tool name.
    - `with_tools` returns a new registry holding these tools and `tools`; the original is
      unchanged and a duplicate name raises `ValueError`.
    """

    @property
    def definitions(self) -> Sequence[ToolDefinition]: ...

    @property
    def risks(self) -> Mapping[str, RiskLevel]: ...

    def get(self, name: str) -> Tool | None: ...

    def with_tools(self, tools: Iterable[Tool]) -> "ToolRegistry": ...


class WorkspaceFiles(Protocol):
    """Port: reads and writes UTF-8 text files confined to the Workspace.

    Contract every implementation must meet:

    - Paths are relative to the Workspace; a path that resolves outside it is refused.
    - `write_text` never writes under a protected root and returns the number of bytes written.
    - Size limits are set at construction.
    - Expected failures raise `ToolError` naming the operation (`read_file`, `write_file`) and
      the reason, never file contents.
    """

    def read_text(self, path: str) -> str: ...

    def write_text(self, path: str, content: str) -> int: ...


@dataclass(frozen=True)
class FetchedPage:
    """One fetched web page: the final URL (fragment removed) and its decoded text."""

    url: str
    text: str


class Fetcher(Protocol):
    """Port: fetches the text of one http(s) URL from the public internet.

    Contract every implementation must meet:

    - `fetch` follows redirects itself and returns the page at the final URL.
    - Every hop is checked before any connection: a URL or address that is not public is
      refused (SSRF safety). Time, size and redirect limits are set at construction.
    - Any failure raises `ToolError` naming the reason, never response bodies.
    """

    async def fetch(self, url: str) -> FetchedPage: ...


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


@dataclass(frozen=True)
class McpToolDescriptor:
    """One tool an MCP server advertises: its own name, description and argument schema."""

    name: str
    description: str
    input_schema: Mapping[str, Any] = field(default_factory=dict)

    def __post_init__(self) -> None:
        object.__setattr__(self, "input_schema", MappingProxyType(dict(self.input_schema)))


@dataclass(frozen=True)
class McpCallResult:
    """What one MCP tool call returned: joined text, the server's error flag, a truncation flag."""

    text: str
    is_error: bool = False
    truncated: bool = False


class McpTransport(Protocol):
    """Port: a connection to one MCP server.

    Contract every implementation must meet:

    - `server_name` names the server (the operator's configured name).
    - `list_tools` returns the server's tools; `call_tool` calls one by its own name and returns
      text only (non-text content is replaced by a short note).
    - Limits (call timeout, output cap) are set at construction; output past the cap is dropped
      and sets `truncated`.
    - Any failure (crash, closed pipe, timeout, invalid or oversized message, protocol error)
      raises `ToolError` with a safe reason; the text never contains server output or stderr.
    - After `close` or a dead server, calls raise `ToolError`; there is no automatic restart.
    """

    server_name: str

    async def list_tools(self) -> Sequence[McpToolDescriptor]: ...

    async def call_tool(self, name: str, arguments: Mapping[str, Any]) -> McpCallResult: ...

    async def close(self) -> None: ...


@dataclass(frozen=True)
class SubAgentResult:
    """How one Sub-agent ended: its answer text, the Loop stop name, whether the text was cut,
    and its cost (steps and token usage) for the run log.

    `stop` is a plain string (`answered`, `max_steps`, ...) because `tooling` cannot import
    `runtime`. `answer` is only meaningful when `stop` is `answered`.
    """

    answer: str
    stop: str
    truncated: bool = False
    steps: int = 0
    input_tokens: int = 0
    output_tokens: int = 0


class FactSaver(Protocol):
    """Port: stores one Fact for the current user.

    Contract every implementation must meet:

    - `save` stores `text` (with an optional Profile key) and returns the text as stored.
    - The user, the source and every write check are fixed at construction.
    - A denied write raises `SafetyDenied`; the Remember tool turns it into a safe tool error.
    """

    async def save(self, text: str, profile_key: str | None) -> str: ...


class SubAgentRunner(Protocol):
    """Port: runs one goal in a fresh agent loop with no history, memory or persona.

    Contract every implementation must meet:

    - `run` returns a `SubAgentResult`; expected failures (budget, loop detected, model error)
      are a non-`answered` result, not an exception. Only programming errors and cancellation
      propagate.
    - Limits (Budget, tool set, answer cap) are set at construction.
    - The Sub-agent never has a `delegate` tool.
    """

    async def run(self, goal: str) -> SubAgentResult: ...
