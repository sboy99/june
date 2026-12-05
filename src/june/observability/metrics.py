"""Metrics port: what is recorded about model calls, tool calls and Gate decisions.

Values carry labels and numbers only, never prompt, tool output or argument content.
The active `Metrics` is held in a context variable (default: a no-op), like Request context.
"""

from collections.abc import Generator, Mapping
from contextlib import contextmanager
from contextvars import ContextVar
from dataclasses import dataclass
from typing import Literal, Protocol

ModelPurpose = Literal["loop", "summarizer", "judge", "sub_agent"]
ToolOutcome = Literal["ok", "error"]
RUN_PURPOSES: frozenset[str] = frozenset({"loop", "sub_agent"})


@dataclass(frozen=True)
class ModelCallRecord:
    """One model call: how long it took and what it used (zero tokens when it failed)."""

    model: str
    purpose: str
    seconds: float
    input_tokens: int
    output_tokens: int
    ok: bool = True


@dataclass(frozen=True)
class ToolCallRecord:
    """One tool call: its name, outcome (`ok` or `error`) and duration."""

    tool: str
    outcome: str
    seconds: float


@dataclass(frozen=True)
class LatencySummary:
    """Count, total and slowest of a series of durations, in seconds."""

    count: int = 0
    total_seconds: float = 0.0
    max_seconds: float = 0.0

    def with_sample(self, seconds: float) -> "LatencySummary":
        return LatencySummary(
            self.count + 1, self.total_seconds + seconds, max(self.max_seconds, seconds)
        )


@dataclass(frozen=True)
class TokenTotals:
    """Input and output token counts."""

    input_tokens: int = 0
    output_tokens: int = 0

    def plus(self, input_tokens: int, output_tokens: int) -> "TokenTotals":
        return TokenTotals(self.input_tokens + input_tokens, self.output_tokens + output_tokens)


@dataclass(frozen=True)
class MetricsSnapshot:
    """Read-only copy of everything recorded so far.

    Keys: model latency and tokens by `(model, purpose)`, tool latency by `(tool, outcome)`,
    Gate decision counts by `(gate, decision)`.
    """

    model_latency: Mapping[tuple[str, str], LatencySummary]
    model_tokens: Mapping[tuple[str, str], TokenTotals]
    tool_latency: Mapping[tuple[str, str], LatencySummary]
    gate_decisions: Mapping[tuple[str, str], int]


class Metrics(Protocol):
    """Port: a sink for the three kinds of facts."""

    def record_model_call(self, record: ModelCallRecord) -> None: ...

    def record_tool_call(self, record: ToolCallRecord) -> None: ...

    def record_gate_decision(self, gate: str, decision: str) -> None: ...


class NoopMetrics:
    """Records nothing; the default when no `Metrics` is bound."""

    def record_model_call(self, record: ModelCallRecord) -> None:
        return None

    def record_tool_call(self, record: ToolCallRecord) -> None:
        return None

    def record_gate_decision(self, gate: str, decision: str) -> None:
        return None


NOOP_METRICS = NoopMetrics()
_metrics: ContextVar[Metrics] = ContextVar("june_metrics", default=NOOP_METRICS)


def current_metrics() -> Metrics:
    """The `Metrics` bound right now (a no-op outside `metrics_context`)."""
    return _metrics.get()


@contextmanager
def metrics_context(metrics: Metrics) -> Generator[None, None, None]:
    """Bind `metrics` for the block, in this task and the tasks it creates."""
    token = _metrics.set(metrics)
    try:
        yield
    finally:
        _metrics.reset(token)
