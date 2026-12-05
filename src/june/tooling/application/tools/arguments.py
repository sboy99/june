"""Argument checks shared by the tools."""

from collections.abc import Mapping
from typing import Any

from june.shared.errors import ToolError


def string_argument(tool: str, arguments: Mapping[str, Any], key: str) -> str:
    """`arguments[key]` as a string, or a `ToolError` naming the tool and the key."""
    value = arguments.get(key)
    if not isinstance(value, str):
        raise ToolError(f"{tool}: argument '{key}' must be a string")
    return value
