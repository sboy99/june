"""The counters behind every in-process `Metrics`: private and mutable, read as snapshots."""

from types import MappingProxyType

from june.observability.metrics import (
    LatencySummary,
    MetricsSnapshot,
    ModelCallRecord,
    TokenTotals,
    ToolCallRecord,
)


class Aggregator:
    """Accumulates records; `snapshot()` returns immutable copies.

    Safe on a single event loop: no `await` happens between reading and writing a counter.
    """

    def __init__(self) -> None:
        self._model_latency: dict[tuple[str, str], LatencySummary] = {}
        self._model_tokens: dict[tuple[str, str], TokenTotals] = {}
        self._tool_latency: dict[tuple[str, str], LatencySummary] = {}
        self._gate_decisions: dict[tuple[str, str], int] = {}

    def record_model_call(self, record: ModelCallRecord) -> None:
        key = (record.model, record.purpose)
        self._model_latency[key] = self._model_latency.get(key, LatencySummary()).with_sample(
            record.seconds
        )
        self._model_tokens[key] = self._model_tokens.get(key, TokenTotals()).plus(
            record.input_tokens, record.output_tokens
        )

    def record_tool_call(self, record: ToolCallRecord) -> None:
        key = (record.tool, record.outcome)
        self._tool_latency[key] = self._tool_latency.get(key, LatencySummary()).with_sample(
            record.seconds
        )

    def record_gate_decision(self, gate: str, decision: str) -> None:
        key = (gate, decision)
        self._gate_decisions[key] = self._gate_decisions.get(key, 0) + 1

    def snapshot(self) -> MetricsSnapshot:
        return MetricsSnapshot(
            model_latency=MappingProxyType(dict(self._model_latency)),
            model_tokens=MappingProxyType(dict(self._model_tokens)),
            tool_latency=MappingProxyType(dict(self._tool_latency)),
            gate_decisions=MappingProxyType(dict(self._gate_decisions)),
        )
