"""One CLI turn that calls a tool: a single trace_id from the interface to the Gate."""

import io
import json

import pytest

from june import composition
from june.interfaces.cli import main
from june.llm import ChatResponse, Message, ToolCall, Usage
from june.llm.adapters.mock import MockChatModel

pytestmark = pytest.mark.e2e

SECRET_FACT = "the-user-likes-private-things-1234"


def _tool_use() -> ChatResponse:
    call = ToolCall("c1", "remember", {"text": SECRET_FACT})
    return ChatResponse(Message.assistant("", tool_calls=(call,)), "tool_use", Usage(1, 1), "mock")


def _answer() -> ChatResponse:
    return ChatResponse(Message.assistant("saved"), "end_turn", Usage(1, 1), "mock")


@pytest.fixture
def run_ask(tmp_path, monkeypatch):
    persona = tmp_path / "SOUL.md"
    persona.write_text("be kind", encoding="utf-8")
    monkeypatch.setenv("JUNE_PERSONA_PATH", str(persona))
    monkeypatch.setenv("JUNE_DATA_DIR", str(tmp_path / "data"))
    monkeypatch.setenv("JUNE_SANDBOX_BACKEND", "local")
    monkeypatch.setenv("JUNE_LOG_LEVEL", "INFO")
    monkeypatch.setattr(
        composition, "build_chat_model", lambda _: MockChatModel([_tool_use(), _answer()])
    )

    def run() -> tuple[int, list[dict]]:
        stderr = io.StringIO()
        code = main(["ask", "please remember"], io.StringIO(), io.StringIO(), stderr)
        lines = [
            json.loads(line) for line in stderr.getvalue().splitlines() if line.startswith("{")
        ]
        return code, lines

    return run


def test_a_tool_turn_has_one_trace_id_and_correctly_parented_spans(run_ask):
    code, lines = run_ask()

    assert code == 0
    spans = [line for line in lines if line["message"] == "span"]
    by_name = {}
    for line in spans:
        by_name.setdefault(line["span_name"], []).append(line)
    assert {"model.call", "tool.call", "gate.decision"} <= set(by_name)
    assert len(by_name["model.call"]) == 2
    # Session-end work (the memory_write Gate) runs after the turn, outside its trace.
    turn_lines = [line for line in lines if line.get("gate") != "memory_write"]
    traces = {line["trace_id"] for line in turn_lines}
    assert len(traces) == 1 and None not in traces
    assert all(line["parent_span_id"] is None for line in by_name["model.call"])
    (tool_span,) = by_name["tool.call"]
    tool_gate = [g for g in by_name["gate.decision"] if g["gate"] == "tool"]
    assert tool_gate and all(g["parent_span_id"] in (None, tool_span["span_id"]) for g in tool_gate)
    assert all(line["status"] == "ok" for line in spans)


def test_no_span_line_carries_raw_content(run_ask):
    _, lines = run_ask()

    assert any(line["message"] == "span" for line in lines)
    assert SECRET_FACT not in json.dumps(lines)
