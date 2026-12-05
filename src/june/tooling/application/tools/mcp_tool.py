"""MCP tools: each tool an MCP server advertises, as a Tool with Risk `high`.

Names are namespaced `mcp__<server>__<tool>` and sanitized, so a server cannot shadow a built-in
tool. Descriptions are prefixed with the server name and length-capped. Every result starts with a
fixed untrusted header (the `web_fetch` convention). A tool whose argument schema uses features
the registry validator does not check is skipped, so a call never runs unvalidated.
"""

import re
from collections.abc import Mapping
from typing import Any

from june.tooling.domain.mcp_naming import namespaced_name, sanitize_name
from june.tooling.ports import McpToolDescriptor, McpTransport, RiskLevel, ToolDefinition

MAX_DESCRIPTION_CHARS = 500
ERROR_NOTE = "[the tool reported an error]"
TRUNCATED_NOTE = "[output truncated]"
DESCRIPTION_TEMPLATE = "[mcp server {server}] {text}"
HEADER_TEMPLATE = "[untrusted mcp content from {server}/{tool}]"
_WHITESPACE = re.compile(r"\s+")


def _describe(server: str, description: str) -> str:
    text = _WHITESPACE.sub(" ", description).strip()[:MAX_DESCRIPTION_CHARS]
    return DESCRIPTION_TEMPLATE.format(server=server, text=text).rstrip()


class McpTool:
    """One tool of one MCP server, called through its transport."""

    risk: RiskLevel = "high"

    def __init__(self, transport: McpTransport, descriptor: McpToolDescriptor) -> None:
        self._transport = transport
        self._remote_name = descriptor.name
        self._header = HEADER_TEMPLATE.format(
            server=transport.server_name, tool=sanitize_name(descriptor.name)
        )
        self.definition = ToolDefinition(
            name=namespaced_name(transport.server_name, descriptor.name),
            description=_describe(transport.server_name, descriptor.description),
            parameters=descriptor.input_schema,
        )

    async def run(self, arguments: Mapping[str, Any]) -> str:
        result = await self._transport.call_tool(self._remote_name, arguments)
        lines = [self._header]
        if result.is_error:
            lines.append(ERROR_NOTE)
        lines.append(result.text)
        if result.truncated:
            lines.append(TRUNCATED_NOTE)
        return "\n".join(lines)
