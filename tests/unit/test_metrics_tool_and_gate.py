import pytest

from fake_tool import FakeTool
from june.llm import ToolCall
from june.observability import metrics_context
from june.observability.adapters.in_memory_metrics import InMemoryMetrics
from june.runtime.adapters.registry_tool_runner import RegistryToolRunner
from june.safety import Verdict, decide
from june.shared.errors import ToolError
from june.tooling.adapters.in_memory_registry import InMemoryToolRegistry

pytestmark = pytest.mark.unit


class Timer:
    def __init__(self, *readings: float) -> None:
        self._readings = iter(readings)

    def __call__(self) -> float:
        return next(self._readings)


class Fixed:
    def __init__(self, verdict: Verdict) -> None:
        self.verdict = verdict

    def classify(self, text: str) -> Verdict:
        return self.verdict


class Broken:
    def classify(self, text: str) -> Verdict:
        raise RuntimeError("boom")


async def test_a_tool_call_records_latency_by_tool_and_outcome():
    metrics = InMemoryMetrics()
    runner = RegistryToolRunner(InMemoryToolRegistry([FakeTool("a")]), monotonic=Timer(1.0, 1.75))

    with metrics_context(metrics):
        await runner.run(ToolCall("c1", "a", {"path": "secret/path"}))

    snap = metrics.snapshot()
    assert snap.tool_latency[("a", "ok")].total_seconds == 0.75
    assert "secret" not in repr(snap)


async def test_a_failing_tool_call_records_an_error_outcome_and_reraises():
    metrics = InMemoryMetrics()
    runner = RegistryToolRunner(InMemoryToolRegistry([]), monotonic=Timer(0.0, 2.0))

    with metrics_context(metrics), pytest.raises(ToolError):
        await runner.run(ToolCall("c1", "nope", {}))

    assert metrics.snapshot().tool_latency[("nope", "error")].count == 1


@pytest.mark.parametrize("decision", ["allow", "deny"])
async def test_decisions_are_counted_by_gate_and_decision(decision):
    metrics = InMemoryMetrics()

    with metrics_context(metrics):
        await decide("input", "text", Fixed(Verdict(decision, "low", "r")))
        await decide("input", "text", Fixed(Verdict(decision, "low", "r")))

    assert dict(metrics.snapshot().gate_decisions) == {("input", decision): 2}


async def test_ask_that_policy_turns_into_deny_counts_as_deny():
    metrics = InMemoryMetrics()

    with metrics_context(metrics):
        await decide("input", "text", Fixed(Verdict("ask", "low", "r")))

    assert dict(metrics.snapshot().gate_decisions) == {("input", "deny"): 1}


async def test_ask_is_counted_where_the_gate_allows_it():
    metrics = InMemoryMetrics()

    with metrics_context(metrics):
        await decide("tool", "text", Fixed(Verdict("ask", "high", "r")))

    assert dict(metrics.snapshot().gate_decisions) == {("tool", "ask"): 1}


async def test_a_checker_failure_counts_as_the_policy_default():
    metrics = InMemoryMetrics()

    with metrics_context(metrics):
        await decide("input", "text", Broken())
        await decide("end_loop", "text", Broken())

    assert dict(metrics.snapshot().gate_decisions) == {
        ("input", "deny"): 1,
        ("end_loop", "allow"): 1,
    }
