"""MCP tools: each tool an MCP server advertises, as a Tool with Risk `high`.

Names are namespaced `mcp__<server>__<tool>` and sanitized, so a server cannot shadow a built-in
tool. Descriptions are prefixed with the server name and length-capped. Every result starts with a
fixed untrusted header (the `web_fetch` convention). A tool whose argument schema uses features
the registry validator does not check is skipped, so a call never runs unvalidated.
"""

import re
from collections.abc import Mapping
from typing import Any

from june.observability import get_logger
from june.tooling.ports import McpToolDescriptor, McpTransport, RiskLevel, ToolDefinition

MAX_TOOL_NAME_CHARS = 64
MAX_DESCRIPTION_CHARS = 500
ERROR_NOTE = "[the tool reported an error]"
TRUNCATED_NOTE = "[output truncated]"
MCP_TOOL_PREFIX = "mcp__"
DESCRIPTION_TEMPLATE = "[mcp server {server}] {text}"
HEADER_TEMPLATE = "[untrusted mcp content from {server}/{tool}]"
_UNSAFE_NAME_CHARS = re.compile(r"[^A-Za-z0-9_-]")
_WHITESPACE = re.compile(r"\s+")
_SCHEMA_KEYS = frozenset(
    {"type", "properties", "required", "additionalProperties", "description", "title", "$schema"}
)
_RULE_KEYS = frozenset({"type", "enum", "description", "title", "default", "items"})
_TYPE_NAMES = frozenset({"string", "integer", "number", "boolean", "array", "object", "null"})

_log = get_logger(__name__)


def _sanitize(text: str) -> str:
    return _UNSAFE_NAME_CHARS.sub("_", text)


def namespaced_name(server: str, tool: str) -> str:
    """`mcp__<server>__<tool>`, sanitized and cut to the model's tool-name limit."""
    prefix = f"{MCP_TOOL_PREFIX}{server}__"
    return prefix + _sanitize(tool)[: MAX_TOOL_NAME_CHARS - len(prefix)]


def _valid_type(value: object) -> bool:
    if isinstance(value, str):
        return value in _TYPE_NAMES
    return isinstance(value, list) and bool(value) and all(_valid_type(v) for v in value)


def _rule_supported(rule: object) -> bool:
    if not isinstance(rule, Mapping) or not set(rule) <= _RULE_KEYS:
        return False
    if "type" in rule and not _valid_type(rule["type"]):
        return False
    return not ("enum" in rule and not isinstance(rule["enum"], list))


def schema_is_supported(schema: Mapping[str, Any]) -> bool:
    """True when every feature of `schema` is one the registry validator actually checks."""
    if not set(schema) <= _SCHEMA_KEYS or schema.get("type", "object") != "object":
        return False
    properties = schema.get("properties", {})
    if not isinstance(properties, Mapping) or not all(map(_rule_supported, properties.values())):
        return False
    required = schema.get("required", [])
    if not isinstance(required, list) or not all(isinstance(key, str) for key in required):
        return False
    return isinstance(schema.get("additionalProperties", True), bool)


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
            server=transport.server_name, tool=_sanitize(descriptor.name)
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


async def build_mcp_tools(transport: McpTransport) -> list[McpTool]:
    """List the server's tools and wrap the ones that can be validated; skip the rest."""
    tools: list[McpTool] = []
    for descriptor in await transport.list_tools():
        if not schema_is_supported(descriptor.input_schema):
            _log.warning(
                "mcp tool %s/%s skipped: unsupported argument schema",
                transport.server_name,
                _sanitize(descriptor.name),
            )
            continue
        tools.append(McpTool(transport, descriptor))
    return tools
