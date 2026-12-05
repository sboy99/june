"""Builds the MCP tools of one server: only tools whose arguments can be validated."""

from june.observability import get_logger
from june.tooling.application.tools.mcp_tool import McpTool
from june.tooling.domain.mcp_naming import sanitize_name
from june.tooling.domain.mcp_schema import schema_is_supported
from june.tooling.ports import McpTransport

_log = get_logger(__name__)


async def build_mcp_tools(transport: McpTransport) -> list[McpTool]:
    """List the server's tools and wrap the ones that can be validated; skip the rest."""
    tools: list[McpTool] = []
    for descriptor in await transport.list_tools():
        if not schema_is_supported(descriptor.input_schema):
            _log.warning(
                "mcp tool %s/%s skipped: unsupported argument schema",
                transport.server_name,
                sanitize_name(descriptor.name),
            )
            continue
        tools.append(McpTool(transport, descriptor))
    return tools
