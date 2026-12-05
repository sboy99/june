import asyncio

import pytest

from june.observability import REDACTED, get_logger, request_context, span

pytestmark = pytest.mark.unit


def span_lines(lines):
    return [line for line in lines() if line["message"] == "span"]


def test_a_span_logs_one_line_with_its_fields_when_it_finishes(log_output):
    _, lines = log_output

    with request_context(trace_id="t1"), span("work", step=2):
        pass

    (line,) = span_lines(lines)
    assert line["level"] == "INFO"
    assert line["span_name"] == "work"
    assert line["status"] == "ok"
    assert line["parent_span_id"] is None
    assert line["step"] == 2
    assert line["trace_id"] == "t1"
    assert isinstance(line["span_id"], str) and line["span_id"]
    assert line["duration_ms"] >= 0


def test_nested_spans_get_their_parent_automatically(log_output):
    _, lines = log_output

    with span("outer"), span("inner"):
        pass

    inner, outer = span_lines(lines)
    assert (inner["span_name"], outer["span_name"]) == ("inner", "outer")
    assert inner["parent_span_id"] == outer["span_id"]
    assert outer["parent_span_id"] is None
    assert inner["span_id"] != outer["span_id"]


def test_sibling_spans_share_a_parent_and_the_parent_is_restored(log_output):
    _, lines = log_output

    with span("outer"):
        with span("a"):
            pass
        with span("b"):
            pass

    a, b, outer = span_lines(lines)
    assert a["parent_span_id"] == b["parent_span_id"] == outer["span_id"]


def test_an_error_logs_status_error_with_the_class_name_only_and_reraises(log_output):
    _, lines = log_output

    with pytest.raises(ValueError), span("boom"):
        raise ValueError("secret message")

    (line,) = span_lines(lines)
    assert line["status"] == "error"
    assert line["error_type"] == "ValueError"
    assert "secret message" not in str(line)


def test_the_parent_span_is_restored_after_an_error(log_output):
    _, lines = log_output

    with span("outer"):
        with pytest.raises(RuntimeError), span("failing"):
            raise RuntimeError
        with span("after"):
            pass

    _, after, outer = span_lines(lines)
    assert after["parent_span_id"] == outer["span_id"]


def test_attributes_are_redacted(log_output):
    _, lines = log_output

    with span("work", api_key="sk-planted-secret-1234567890"):
        pass

    (line,) = span_lines(lines)
    assert line["api_key"] == REDACTED


def test_attributes_set_inside_the_block_are_logged(log_output):
    _, lines = log_output

    with span("work") as active:
        active.set(result_size=5)

    (line,) = span_lines(lines)
    assert line["result_size"] == 5


def test_a_span_outside_any_span_has_no_parent_afterwards(log_output):
    _, lines = log_output

    with span("one"):
        pass
    with span("two"):
        pass

    one, two = span_lines(lines)
    assert one["parent_span_id"] is None and two["parent_span_id"] is None


async def test_concurrent_tasks_keep_separate_parents(log_output):
    _, lines = log_output

    async def worker(name: str) -> None:
        with span(name):
            await asyncio.sleep(0)
            with span(f"{name}.child"):
                await asyncio.sleep(0)

    await asyncio.gather(worker("a"), worker("b"))

    by_name = {line["span_name"]: line for line in span_lines(lines)}
    assert by_name["a.child"]["parent_span_id"] == by_name["a"]["span_id"]
    assert by_name["b.child"]["parent_span_id"] == by_name["b"]["span_id"]
    assert by_name["a"]["parent_span_id"] is None


def test_other_log_lines_are_unaffected(log_output):
    _, lines = log_output

    with span("work"):
        get_logger("june.x").info("hello")

    assert [line["message"] for line in lines()] == ["hello", "span"]
