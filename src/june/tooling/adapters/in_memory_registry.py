"""In-memory `ToolRegistry`: tools held in a name-keyed map fixed at construction."""

from collections.abc import Iterable, Mapping, Sequence
from types import MappingProxyType

from june.tooling.ports import RiskLevel, Tool, ToolDefinition, ToolRegistry


class InMemoryToolRegistry:
    """Looks tools up by name; rejects duplicate and blank names at construction."""

    def __init__(self, tools: Iterable[Tool]) -> None:
        by_name: dict[str, Tool] = {}
        for tool in tools:
            name = tool.definition.name
            if not name.strip():
                raise ValueError("tool name is blank")
            if name in by_name:
                raise ValueError(f"duplicate tool name: {name}")
            by_name[name] = tool
        self._tools: Mapping[str, Tool] = MappingProxyType(by_name)

    @property
    def definitions(self) -> Sequence[ToolDefinition]:
        return tuple(tool.definition for tool in self._tools.values())

    @property
    def risks(self) -> Mapping[str, RiskLevel]:
        return MappingProxyType({name: tool.risk for name, tool in self._tools.items()})

    def get(self, name: str) -> Tool | None:
        return self._tools.get(name)

    def with_tools(self, tools: Iterable[Tool]) -> ToolRegistry:
        """A new registry holding these tools and `tools`; a duplicate name raises `ValueError`."""
        return InMemoryToolRegistry([*self._tools.values(), *tools])
