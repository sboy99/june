import asyncio
import logging

import pytest

from june.observability import (
    NOOP_METRICS,
    ModelCallRecord,
    Prices,
    ToolCallRecord,
    compute_cost,
    current_metrics,
    get_logger,
    metrics_context,
    record_gate_decision,
    record_model_call,
    record_tool_call,
    run_scope,
)
from june.observability.adapters.in_memory_metrics import InMemoryMetrics
from june.observability.metrics import TokenTotals

pytestmark = pytest.mark.unit


def _model(purpose="loop", model="m", seconds=1.0, tokens_in=10, tokens_out=5, ok=True):
    return ModelCallRecord(model, purpose, seconds, tokens_in, tokens_out, ok)


def test_recording_with_nothing_bound_is_a_no_op():
    assert current_metrics() is NOOP_METRICS

    record_model_call(_model())
    record_tool_call(ToolCallRecord("t", "ok", 0.1))
    record_gate_decision("tool", "allow")


def test_recorded_facts_appear_in_the_snapshot():
    metrics = InMemoryMetrics()

    with metrics_context(metrics):
        record_model_call(_model(seconds=1.0))
        record_model_call(_model(seconds=3.0, tokens_in=1, tokens_out=2))
        record_tool_call(ToolCallRecord("read_file", "ok", 0.5))
        record_gate_decision("tool", "deny")
        record_gate_decision("tool", "deny")
        record_gate_decision("input", "allow")

    snap = metrics.snapshot()
    latency = snap.model_latency[("m", "loop")]
    assert (latency.count, latency.total_seconds, latency.max_seconds) == (2, 4.0, 3.0)
    assert snap.model_tokens[("m", "loop")] == TokenTotals(11, 7)
    assert snap.tool_latency[("read_file", "ok")].count == 1
    assert dict(snap.gate_decisions) == {("tool", "deny"): 2, ("input", "allow"): 1}


def test_metrics_are_unbound_after_the_block():
    with metrics_context(InMemoryMetrics()):
        pass

    assert current_metrics() is NOOP_METRICS


def test_snapshot_is_a_copy_that_does_not_change_later():
    metrics = InMemoryMetrics()
    with metrics_context(metrics):
        record_gate_decision("tool", "allow")
        before = metrics.snapshot()
        record_gate_decision("tool", "allow")

    assert before.gate_decisions[("tool", "allow")] == 1
    assert metrics.snapshot().gate_decisions[("tool", "allow")] == 2


def test_run_summary_sums_loop_and_sub_agent_tokens():
    with run_scope(Prices(None, None)) as run:
        record_model_call(_model("loop", tokens_in=10, tokens_out=5))
        record_model_call(_model("sub_agent", tokens_in=2, tokens_out=1))
        record_tool_call(ToolCallRecord("t", "error", 0.2))

    summary = run.summary()
    assert (summary.input_tokens, summary.output_tokens) == (12, 6)
    assert (summary.model_calls, summary.tool_calls) == (2, 1)
    assert summary.cost_usd is None


async def test_a_nested_task_rolls_into_the_run_that_started_it():
    async def sub_agent():
        record_model_call(_model("sub_agent", tokens_in=7, tokens_out=3))

    with run_scope(Prices(None, None)) as run:
        record_model_call(_model("loop", tokens_in=1, tokens_out=1))
        await asyncio.gather(asyncio.create_task(sub_agent()), asyncio.create_task(sub_agent()))

    assert (run.summary().input_tokens, run.summary().output_tokens) == (15, 7)


async def test_concurrent_runs_are_isolated():
    async def one_run(tokens: int):
        with run_scope(Prices(None, None)) as run:
            await asyncio.sleep(0)
            record_model_call(_model(tokens_in=tokens, tokens_out=0))
            await asyncio.sleep(0)
        return run.summary().input_tokens

    assert await asyncio.gather(one_run(1), one_run(20)) == [1, 20]


def test_cost_is_tokens_times_price_per_million():
    usage = TokenTotals(2_000_000, 500_000)

    assert compute_cost(usage, 3.0, 15.0) == pytest.approx(13.5)


@pytest.mark.parametrize("prices", [(None, 1.0), (1.0, None), (None, None)])
def test_cost_is_absent_when_a_price_is_unset(prices):
    assert compute_cost(TokenTotals(10, 10), *prices) is None


def test_run_cost_uses_the_scope_prices():
    with run_scope(Prices(1.0, 2.0)) as run:
        record_model_call(_model(tokens_in=1_000_000, tokens_out=1_000_000))

    assert run.summary().cost_usd == pytest.approx(3.0)


def test_run_scope_logs_one_run_metrics_line_with_numbers_only(log_output):
    _, lines = log_output

    with pytest.raises(RuntimeError), run_scope(Prices(1.0, 1.0)):
        record_model_call(_model(tokens_in=3, tokens_out=4, seconds=0.5))
        record_tool_call(ToolCallRecord("read_file", "ok", 0.25))
        record_gate_decision("tool", "allow")
        raise RuntimeError("boom")

    (line,) = [entry for entry in lines() if entry["message"] == "run_metrics"]
    assert (line["input_tokens"], line["output_tokens"]) == (3, 4)
    assert line["cost_usd"] == pytest.approx(7e-6)
    assert (line["model_calls"], line["tool_calls"]) == (1, 1)
    assert line["model_latency"] == {"m": {"count": 1, "total_seconds": 0.5, "max_seconds": 0.5}}
    assert line["tool_latency"]["read_file"]["count"] == 1
    assert line["gate_decisions"] == {"tool:allow": 1}


def test_token_count_keys_keep_numbers_but_still_mask_strings(log_output):
    _, lines = log_output

    get_logger("june.test").info("x", extra={"input_tokens": 5, "output_tokens": "sk-abcdefghij"})

    (line,) = lines()
    assert line["input_tokens"] == 5
    assert line["output_tokens"] == "[REDACTED]"


def test_a_failing_run_metrics_log_does_not_mask_the_original_error(monkeypatch, log_output):
    _, lines = log_output

    def broken_info(*args, **kwargs):
        raise OSError("log sink down")

    monkeypatch.setattr(logging.getLogger("june.observability.run_scope"), "info", broken_info)

    with pytest.raises(RuntimeError, match="boom"), run_scope(Prices(None, None)):
        raise RuntimeError("boom")

    warnings = [e for e in lines() if e["message"] == "run_metrics_failed"]
    assert len(warnings) == 1


def test_a_failing_run_metrics_log_does_not_break_a_clean_run(monkeypatch):
    def broken_info(*args, **kwargs):
        raise OSError("log sink down")

    monkeypatch.setattr(logging.getLogger("june.observability.run_scope"), "info", broken_info)

    with run_scope(Prices(None, None)) as run:
        pass

    assert run.summary().model_calls == 0
