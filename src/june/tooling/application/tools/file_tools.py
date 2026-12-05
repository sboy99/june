"""The `read_file` and `write_file` tools: validate arguments, then call `WorkspaceFiles`."""

from collections.abc import Mapping
from typing import Any

from june.shared.errors import ToolError
from june.tooling.ports import RiskLevel, ToolDefinition, WorkspaceFiles

_PATH_PROPERTY = {"type": "string", "description": "File path, relative to the workspace."}


def _object_schema(properties: Mapping[str, Any]) -> dict[str, Any]:
    """A closed JSON-schema object whose properties are all required."""
    return {
        "type": "object",
        "properties": dict(properties),
        "required": list(properties),
        "additionalProperties": False,
    }


def _string_argument(tool: str, arguments: Mapping[str, Any], key: str) -> str:
    value = arguments.get(key)
    if not isinstance(value, str):
        raise ToolError(f"{tool}: argument '{key}' must be a string")
    return value


class ReadFileTool:
    """Read a UTF-8 text file from the Workspace."""

    risk: RiskLevel = "low"
    definition = ToolDefinition(
        name="read_file",
        description="Read a UTF-8 text file from the workspace and return its contents.",
        parameters=_object_schema({"path": _PATH_PROPERTY}),
    )

    def __init__(self, files: WorkspaceFiles) -> None:
        self._files = files

    async def run(self, arguments: Mapping[str, Any]) -> str:
        return self._files.read_text(_string_argument("read_file", arguments, "path"))


class WriteFileTool:
    """Create or overwrite a UTF-8 text file in the Workspace, never under a protected root."""

    risk: RiskLevel = "high"
    definition = ToolDefinition(
        name="write_file",
        description=(
            "Create or overwrite a UTF-8 text file in the workspace, creating parent directories."
        ),
        parameters=_object_schema({"path": _PATH_PROPERTY, "content": {"type": "string"}}),
    )

    def __init__(self, files: WorkspaceFiles) -> None:
        self._files = files

    async def run(self, arguments: Mapping[str, Any]) -> str:
        path = _string_argument("write_file", arguments, "path")
        content = _string_argument("write_file", arguments, "content")
        written = self._files.write_text(path, content)
        return f"wrote {written} bytes to {path}"
