"""A fake `McpTransport` shared by the MCP tests."""

from collections.abc import Mapping, Sequence
from typing import Any

from june.shared.errors import ToolError
from june.tooling import McpCallResult, McpToolDescriptor

OBJECT_SCHEMA: Mapping[str, Any] = {
    "type": "object",
    "properties": {"q": {"type": "string"}},
    "required": ["q"],
}


def descriptor(
    name: str = "search", description: str = "find things", schema: Mapping[str, Any] | None = None
) -> McpToolDescriptor:
    return McpToolDescriptor(name, description, OBJECT_SCHEMA if schema is None else schema)


def tool_error() -> ToolError:
    return ToolError("mcp docs: server closed its connection")


class FakeMcpTransport:
    def __init__(
        self,
        server_name: str = "docs",
        tools: Sequence[McpToolDescriptor] | None = None,
        result: McpCallResult | None = None,
        error: Exception | None = None,
        list_error: Exception | None = None,
    ) -> None:
        self.server_name = server_name
        self._tools = [descriptor()] if tools is None else list(tools)
        self._result = result or McpCallResult("found it")
        self._error = error
        self._list_error = list_error
        self.calls: list[tuple[str, Mapping[str, Any]]] = []
        self.closed = False

    async def list_tools(self) -> Sequence[McpToolDescriptor]:
        if self._list_error is not None:
            raise self._list_error
        return tuple(self._tools)

    async def call_tool(self, name: str, arguments: Mapping[str, Any]) -> McpCallResult:
        self.calls.append((name, arguments))
        if self._error is not None:
            raise self._error
        return self._result

    async def close(self) -> None:
        self.closed = True
