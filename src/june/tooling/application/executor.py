"""The tool executor: finds a tool in a registry, validates its arguments, runs it."""

from collections.abc import Mapping
from typing import Any

from june.observability import get_logger
from june.shared.errors import AgentError, ToolError
from june.tooling.domain.validation import validate_arguments
from june.tooling.ports import ToolRegistry

_log = get_logger(__name__)


class ToolExecutor:
    """Runs tools from any `ToolRegistry`; unexpected failures become a safe `ToolError`."""

    def __init__(self, registry: ToolRegistry) -> None:
        self._registry = registry

    async def run(self, name: str, arguments: Mapping[str, Any]) -> str:
        tool = self._registry.get(name)
        if tool is None:
            raise ToolError(f"unknown tool: {name}")
        validate_arguments(tool.definition.parameters, arguments)
        try:
            return await tool.run(arguments)
        except AgentError:
            raise
        except Exception as exc:
            _log.warning("tool %s failed: %s", name, type(exc).__name__)
            raise ToolError(f"tool {name} failed") from exc
