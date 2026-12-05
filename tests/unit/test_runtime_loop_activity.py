import pytest
from test_runtime_loop import INPUT, FakeTools, answer, call, tool_use

from june.llm.adapters.mock import MockChatModel
from june.observability import ModelThinking, ToolFinished, ToolStarted, activity_context
from june.runtime import AgentLoop, LoopStop
from june.shared import ToolError

pytestmark = pytest.mark.unit


class Recorder:
    def __init__(self) -> None:
        self.events: list[object] = []

    def report(self, event: object) -> None:
        self.events.append(event)


async def run_with_recorder(model, tools) -> list[object]:
    recorder = Recorder()
    with activity_context(recorder):
        await AgentLoop(model, tools).run(INPUT)
    return recorder.events


async def test_emits_model_and_tool_events_in_order_for_an_ok_call():
    model = MockChatModel([tool_use(call("a")), answer("ok")])

    events = await run_with_recorder(model, FakeTools({"echo": "out"}))

    kinds = [type(event).__name__ for event in events]
    assert kinds == [
        "ModelThinking",
        "ModelThinking",
        "ToolStarted",
        "ToolFinished",
        "ModelThinking",
        "ModelThinking",
    ]
    assert events[2] == ToolStarted("echo", "text=hi")
    finished = events[3]
    assert isinstance(finished, ToolFinished)
    assert (finished.tool, finished.outcome, finished.error_code) == ("echo", "ok", None)
    assert [e.active for e in events if isinstance(e, ModelThinking)] == [True, False] * 2


async def test_a_raising_tool_finishes_with_error_and_its_code():
    model = MockChatModel([tool_use(call("a")), answer("ok")])

    events = await run_with_recorder(model, FakeTools({"echo": ToolError("bad")}))

    finished = next(e for e in events if isinstance(e, ToolFinished))
    assert finished.outcome == "error"
    assert finished.error_code == ToolError("bad").code


async def test_an_unknown_tool_is_started_and_finished_as_an_error():
    model = MockChatModel([tool_use(call("a", "nope")), answer("ok")])

    events = await run_with_recorder(model, FakeTools())

    finished = next(e for e in events if isinstance(e, ToolFinished))
    assert (finished.tool, finished.outcome, finished.error_code) == (
        "nope",
        "error",
        "unknown_tool",
    )


async def test_without_a_reporter_the_loop_runs_unchanged():
    model = MockChatModel([tool_use(call("a")), answer("ok")])

    result = await AgentLoop(model, FakeTools({"echo": "out"})).run(INPUT)

    assert result.reply == "ok"


class RaisingReporter:
    def report(self, event: object) -> None:
        raise RuntimeError("reporter broke")


async def test_a_raising_reporter_does_not_break_the_loop():
    model = MockChatModel([tool_use(call("a")), answer("ok")])

    with activity_context(RaisingReporter()):
        result = await AgentLoop(model, FakeTools({"echo": "out"})).run(INPUT)

    assert result.stop is LoopStop.ANSWERED
