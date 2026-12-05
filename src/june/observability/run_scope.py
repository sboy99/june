"""Run scope: tokens, cost and timings of one run, ended by one `run_metrics` log line.

A run is one agent-loop run (a Chat service turn). Sub-agents run inside the delegating
run's context, so their usage rolls into it. Fields are numbers and labels only.
"""

from collections.abc import Generator, Mapping
from contextlib import contextmanager
from contextvars import ContextVar
from dataclasses import dataclass
from types import MappingProxyType
from typing import Any

from june.observability.aggregate import Aggregator
from june.observability.cost import Prices, compute_cost
from june.observability.logging import get_logger
from june.observability.metrics import LatencySummary, MetricsSnapshot, TokenTotals

RUN_METRICS_MESSAGE = "run_metrics"
RUN_METRICS_FAILED_MESSAGE = "run_metrics_failed"
_log = get_logger(__name__)


@dataclass(frozen=True)
class RunSummary:
    """What one run used (latency by model and tool name, decisions by `gate:decision`)."""

    input_tokens: int
    output_tokens: int
    cost_usd: float | None
    model_calls: int
    tool_calls: int
    model_latency: Mapping[str, LatencySummary]
    tool_latency: Mapping[str, LatencySummary]
    gate_decisions: Mapping[str, int]

    def log_fields(self) -> dict[str, Any]:
        """The summary as JSON-friendly log extras."""
        return {
            "input_tokens": self.input_tokens,
            "output_tokens": self.output_tokens,
            "cost_usd": self.cost_usd,
            "model_calls": self.model_calls,
            "tool_calls": self.tool_calls,
            "model_latency": _latency_fields(self.model_latency),
            "tool_latency": _latency_fields(self.tool_latency),
            "gate_decisions": dict(self.gate_decisions),
        }


def _latency_fields(latency: Mapping[str, LatencySummary]) -> dict[str, dict[str, float]]:
    return {
        name: {
            "count": item.count,
            "total_seconds": round(item.total_seconds, 6),
            "max_seconds": round(item.max_seconds, 6),
        }
        for name, item in latency.items()
    }


def _merge(items: Mapping[tuple[str, str], LatencySummary]) -> dict[str, LatencySummary]:
    merged: dict[str, LatencySummary] = {}
    for (name, _), item in items.items():
        old = merged.get(name, LatencySummary())
        merged[name] = LatencySummary(
            old.count + item.count,
            old.total_seconds + item.total_seconds,
            max(old.max_seconds, item.max_seconds),
        )
    return merged


def summarize_run(snapshot: MetricsSnapshot, prices: Prices) -> RunSummary:
    """Fold a run's snapshot into a `RunSummary`; loop and Sub-agent tokens are summed."""
    used = TokenTotals()
    for tokens in snapshot.model_tokens.values():
        used = used.plus(tokens.input_tokens, tokens.output_tokens)
    decisions: dict[str, int] = {}
    for (gate, decision), count in snapshot.gate_decisions.items():
        decisions[f"{gate}:{decision}"] = count
    return RunSummary(
        input_tokens=used.input_tokens,
        output_tokens=used.output_tokens,
        cost_usd=compute_cost(used, prices.input_per_mtok, prices.output_per_mtok),
        model_calls=sum(item.count for item in snapshot.model_latency.values()),
        tool_calls=sum(item.count for item in snapshot.tool_latency.values()),
        model_latency=MappingProxyType(_merge(snapshot.model_latency)),
        tool_latency=MappingProxyType(_merge(snapshot.tool_latency)),
        gate_decisions=MappingProxyType(decisions),
    )


class RunAccumulator(Aggregator):
    """The counters of one run, with the prices its cost is computed from."""

    def __init__(self, prices: Prices) -> None:
        super().__init__()
        self._prices = prices

    def summary(self) -> RunSummary:
        return summarize_run(self.snapshot(), self._prices)


_run: ContextVar[RunAccumulator | None] = ContextVar("june_run", default=None)


def current_run() -> RunAccumulator | None:
    """The run accumulator bound right now, or `None` outside a run."""
    return _run.get()


def _log_summary(run: RunAccumulator) -> None:
    """Log the run's summary; a failure here is warned about, never raised."""
    try:
        _log.info(RUN_METRICS_MESSAGE, extra=run.summary().log_fields())
    except Exception:
        _log.warning(RUN_METRICS_FAILED_MESSAGE, exc_info=True)


@contextmanager
def run_scope(prices: Prices | None = None) -> Generator[RunAccumulator, None, None]:
    """Start a run: bind a fresh accumulator, and log `run_metrics` on exit (even on error).

    Logging the summary can never replace the run's own exception.
    """
    run = RunAccumulator(prices or Prices())
    token = _run.set(run)
    try:
        yield run
    finally:
        _run.reset(token)
        _log_summary(run)
