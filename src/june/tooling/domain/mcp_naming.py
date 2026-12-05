"""Names of MCP tools: `mcp__<server>__<tool>`, sanitized so a server cannot shadow a built-in."""

import re

MAX_TOOL_NAME_CHARS = 64
MCP_TOOL_PREFIX = "mcp__"
_UNSAFE_NAME_CHARS = re.compile(r"[^A-Za-z0-9_-]")


def sanitize_name(text: str) -> str:
    """`text` with every character outside letters, digits, `_` and `-` replaced by `_`."""
    return _UNSAFE_NAME_CHARS.sub("_", text)


def namespaced_name(server: str, tool: str) -> str:
    """`mcp__<server>__<tool>`, sanitized and cut to the model's tool-name limit."""
    prefix = f"{MCP_TOOL_PREFIX}{server}__"
    return prefix + sanitize_name(tool)[: MAX_TOOL_NAME_CHARS - len(prefix)]
