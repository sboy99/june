import logging

import pytest
from test_runtime_loop import INPUT, FakeTools, answer, call, span_lines, tool_use

from june.llm.adapters.mock import MockChatModel
from june.runtime import AgentLoop
from june.shared import ToolError

pytestmark = pytest.mark.unit


async def test_each_tool_run_is_a_span_with_digests_and_no_raw_values(log_output):
    stream, lines = log_output
    logging.getLogger("june").setLevel(logging.INFO)
    model = MockChatModel([tool_use(call("a")), answer("ok")])

    await AgentLoop(model, FakeTools({"echo": "tool output secret-ish"})).run(INPUT)

    (line,) = span_lines(lines, "tool.call")
    assert line["tool"] == "echo" and line["status"] == "ok"
    assert line["arguments_size"] > 0 and len(line["arguments_hash"]) == 16
    assert line["result_size"] == len("tool output secret-ish")
    assert "tool output secret-ish" not in stream.getvalue()


async def test_a_failing_tool_span_has_status_error(log_output):
    _, lines = log_output
    model = MockChatModel([tool_use(call("a")), answer("ok")])

    await AgentLoop(model, FakeTools({"echo": ToolError("bad")})).run(INPUT)

    (line,) = span_lines(lines, "tool.call")
    assert (line["status"], line["error_type"]) == ("error", "ToolError")


async def test_tool_spans_are_not_opened_for_unknown_tools(log_output):
    _, lines = log_output
    model = MockChatModel([tool_use(call("a", "nope")), answer("ok")])

    await AgentLoop(model, FakeTools()).run(INPUT)

    assert span_lines(lines, "tool.call") == []
