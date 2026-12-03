"""The runtime Sub-agent runner: fresh prompt, allowlisted tools, Budget, answer cap."""

from collections.abc import Sequence

import pytest

from june.llm import ChatResponse, Message, ToolCall, ToolResult, ToolSpec, Usage
from june.llm.adapters.mock import MockChatModel
from june.runtime import AllowlistToolRunner, Budget, SubAgentLoopRunner
from june.shared.errors import AgentError, PermanentAdapterError, ToolError

pytestmark = pytest.mark.unit


class FakeRunner:
    def __init__(self, names: Sequence[str]) -> None:
        self.specs = tuple(ToolSpec(name, "d", {}) for name in names)
        self.calls: list[str] = []

    async def run(self, call: ToolCall) -> ToolResult:
        self.calls.append(call.name)
        return ToolResult(call.id, f"ran {call.name}")


def tool_use(name: str, **arguments: str) -> ChatResponse:
    message = Message.assistant("", tool_calls=(ToolCall("c1", name, arguments),))
    return ChatResponse(message, "tool_use", Usage(1, 1), "mock")


def make(script, tools=None, budget=None, **kwargs):
    model = MockChatModel(script)
    runner = SubAgentLoopRunner(
        model, tools or FakeRunner(["read_file"]), budget or Budget(max_steps=5), **kwargs
    )
    return model, runner


async def test_allowlist_exposes_only_listed_specs_and_refuses_others():
    inner = FakeRunner(["read_file", "write_file"])
    restricted = AllowlistToolRunner(inner, ["read_file", "missing"])

    assert [s.name for s in restricted.specs] == ["read_file"]
    assert (await restricted.run(ToolCall("1", "read_file", {}))).content == "ran read_file"
    with pytest.raises(ToolError, match="unknown tool"):
        await restricted.run(ToolCall("2", "write_file", {}))
    assert inner.calls == ["read_file"]


async def test_the_helper_gets_only_the_instruction_and_the_goal_and_the_restricted_tools():
    model, runner = make(["done"])

    result = await runner.run("find the thing")

    (call,) = model.calls
    assert [(m.role) for m in call.messages] == ["system", "user"]
    assert call.messages[1].content == "find the thing"
    assert "helper" in call.messages[0].content.lower()
    assert [t.name for t in call.tools] == ["read_file"]
    assert (result.answer, result.stop, result.truncated) == ("done", "answered", False)


async def test_a_tool_call_inside_the_helper_runs_through_the_given_runner():
    tools = FakeRunner(["read_file"])
    model, runner = make([tool_use("read_file", path="a"), "final"], tools)

    result = await runner.run("g")

    assert tools.calls == ["read_file"] and result.answer == "final"


async def test_a_call_to_a_tool_outside_the_allowlist_comes_back_as_an_error_result():
    tools = FakeRunner(["read_file"])
    model, runner = make([tool_use("delegate", goals="x"), "final"], tools)

    await runner.run("g")

    tool_message = model.calls[1].messages[-1]
    assert tool_message.tool_result.is_error and "unknown tool" in tool_message.tool_result.content
    assert tools.calls == []


async def test_budget_exhaustion_is_a_non_answered_result_with_the_stop_name():
    model, runner = make(
        [tool_use("read_file", path="a"), tool_use("read_file", path="b")],
        budget=Budget(max_steps=2),
    )

    result = await runner.run("g")

    assert (result.stop, result.answer) == ("max_steps", "")


async def test_a_model_error_is_a_non_answered_result_not_an_exception():
    _, runner = make([PermanentAdapterError("down")])

    result = await runner.run("g")

    assert (result.stop, result.answer) == ("model_error", "")


async def test_the_result_carries_steps_and_usage_for_the_run_log():
    _, runner = make([tool_use("read_file", path="a"), "final"])

    result = await runner.run("g")

    assert result.steps == 2
    assert result.input_tokens > 0 and result.output_tokens > 0


def test_a_tool_error_is_an_agent_error_so_the_loop_turns_it_into_an_error_result():
    assert issubclass(ToolError, AgentError)
