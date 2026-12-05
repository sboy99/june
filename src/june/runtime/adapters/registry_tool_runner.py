"""Adapts the tool registry into the runtime `ToolRunner` (see ADR 0012)."""

import time
from collections.abc import Callable, Sequence

from june.llm import ToolCall, ToolResult, ToolSpec
from june.observability import ToolCallRecord, ToolOutcome, record_tool_call
from june.tooling import ToolExecutor, ToolRegistry


class RegistryToolRunner:
    """A `ToolRunner` backed by a `ToolRegistry`."""

    def __init__(
        self, registry: ToolRegistry, monotonic: Callable[[], float] = time.monotonic
    ) -> None:
        self._monotonic = monotonic
        self._registry = registry
        self._executor = ToolExecutor(registry)

    @property
    def specs(self) -> Sequence[ToolSpec]:
        return tuple(
            ToolSpec(d.name, d.description, d.parameters) for d in self._registry.definitions
        )

    async def run(self, call: ToolCall) -> ToolResult:
        started = self._monotonic()
        try:
            content = await self._executor.run(call.name, call.arguments)
        except BaseException:
            self._record(call.name, "error", started)
            raise
        self._record(call.name, "ok", started)
        return ToolResult(call_id=call.id, content=content)

    def _record(self, tool: str, outcome: ToolOutcome, started: float) -> None:
        record_tool_call(ToolCallRecord(tool, outcome, self._monotonic() - started))
