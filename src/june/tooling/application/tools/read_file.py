"""The `read_file` tool: reads a UTF-8 text file from the Workspace through `WorkspaceFiles`."""

from collections.abc import Mapping
from typing import Any

from june.tooling.application.helpers.arguments import string_argument
from june.tooling.ports import RiskLevel, ToolDefinition, WorkspaceFiles

TOOL_NAME = "read_file"
TOOL_DESCRIPTION = "Read a UTF-8 text file from the workspace and return its contents."
TOOL_PARAMETERS = {
    "type": "object",
    "properties": {
        "path": {"type": "string", "description": "File path, relative to the workspace."},
    },
    "required": ["path"],
    "additionalProperties": False,
}


class ReadFileTool:
    """Read a UTF-8 text file from the Workspace."""

    risk: RiskLevel = "low"
    definition = ToolDefinition(
        name=TOOL_NAME, description=TOOL_DESCRIPTION, parameters=TOOL_PARAMETERS
    )

    def __init__(self, files: WorkspaceFiles) -> None:
        self._files = files

    async def run(self, arguments: Mapping[str, Any]) -> str:
        return self._files.read_text(string_argument(TOOL_NAME, arguments, "path"))
