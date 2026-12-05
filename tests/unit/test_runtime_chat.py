import pytest

from june.agent import build_agent
from june.config import Settings
from june.llm.adapters.mock import MockChatModel
from june.observability import request_context
from june.runtime import AgentLoop
from june.shared import PermanentAdapterError

pytestmark = pytest.mark.unit


async def test_log_lines_of_a_chat_call_carry_the_request_ids(tmp_path, log_output):
    persona = tmp_path / "SOUL.md"
    persona.write_text("be kind", encoding="utf-8")
    app = build_agent(Settings(persona_path=persona, data_dir=tmp_path / "data"))
    broken_loop = AgentLoop(MockChatModel([PermanentAdapterError("x")]), None)
    failing = app.chat_service.with_agent_loop(broken_loop)
    _, lines = log_output
    session = await app.chat_service.start_session("u1")

    await failing.chat(session, "hello")

    warned = [line for line in lines() if "model call failed" in str(line)]
    assert warned and warned[0]["session_id"] == session.id and warned[0]["user_id"] == "u1"
    assert warned[0]["trace_id"]


async def test_with_agent_loop_returns_a_new_service_and_leaves_the_original_alone(tmp_path):
    persona = tmp_path / "SOUL.md"
    persona.write_text("be kind", encoding="utf-8")
    app = build_agent(Settings(persona_path=persona, data_dir=tmp_path / "data"))
    other_loop = AgentLoop(MockChatModel(["swapped"]), None)

    swapped = app.chat_service.with_agent_loop(other_loop)

    assert swapped is not app.chat_service
    session = await swapped.start_session("u1")
    assert (await swapped.chat(session, "hi")).reply == "swapped"
    assert (await app.chat_service.chat(session, "hi")).reply != "swapped"


async def test_chat_reuses_a_trace_id_bound_by_the_interface(tmp_path, log_output):
    persona = tmp_path / "SOUL.md"
    persona.write_text("be kind", encoding="utf-8")
    app = build_agent(Settings(persona_path=persona, data_dir=tmp_path / "data"))
    broken_loop = AgentLoop(MockChatModel([PermanentAdapterError("x")]), None)
    failing = app.chat_service.with_agent_loop(broken_loop)
    _, lines = log_output
    session = await app.chat_service.start_session("u1")

    with request_context(trace_id="edge-trace"):
        await failing.chat(session, "hello")

    warned = [line for line in lines() if "model call failed" in str(line)]
    assert warned and warned[0]["trace_id"] == "edge-trace"
