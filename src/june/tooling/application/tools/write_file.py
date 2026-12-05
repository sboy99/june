"""The `write_file` tool: writes a UTF-8 text file in the Workspace through `WorkspaceFiles`."""

from collections.abc import Mapping
from typing import Any

from june.tooling.application.helpers.arguments import string_argument
from june.tooling.ports import RiskLevel, ToolDefinition, WorkspaceFiles

TOOL_NAME = "write_file"
TOOL_DESCRIPTION = (
    "Create or overwrite a UTF-8 text file in the workspace, creating parent directories."
)
TOOL_PARAMETERS = {
    "type": "object",
    "properties": {
        "path": {"type": "string", "description": "File path, relative to the workspace."},
        "content": {"type": "string"},
    },
    "required": ["path", "content"],
    "additionalProperties": False,
}


class WriteFileTool:
    """Create or overwrite a UTF-8 text file in the Workspace, never under a protected root."""

    risk: RiskLevel = "high"
    definition = ToolDefinition(
        name=TOOL_NAME, description=TOOL_DESCRIPTION, parameters=TOOL_PARAMETERS
    )

    def __init__(self, files: WorkspaceFiles) -> None:
        self._files = files

    async def run(self, arguments: Mapping[str, Any]) -> str:
        path = string_argument(TOOL_NAME, arguments, "path")
        content = string_argument(TOOL_NAME, arguments, "content")
        written = self._files.write_text(path, content)
        return f"wrote {written} bytes to {path}"
