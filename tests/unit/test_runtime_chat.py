import pytest

from june.agent import build_agent
from june.config import Settings
from june.llm.adapters.mock import MockChatModel
from june.memory import EventKind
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


async def test_persona_state_reaches_the_prompt_and_an_affect_failure_omits_it(
    tmp_path, log_output, monkeypatch
):
    persona = tmp_path / "SOUL.md"
    persona.write_text("be kind", encoding="utf-8")
    app = build_agent(Settings(persona_path=persona, data_dir=tmp_path / "data"))
    _, lines = log_output
    session = await app.chat_service.start_session("u1")

    first = await app.chat_service.chat(session, "hello")
    assert "## Persona state" in app.chat_model.calls[-1].messages[0].content

    async def broken(*args, **kwargs):
        raise PermanentAdapterError("affect down")

    monkeypatch.setattr(app.affect, "snapshot", broken)
    second = await app.chat_service.chat(first.session, "hello again")

    assert second.reply and second.stop == first.stop
    assert "## Persona state" not in app.chat_model.calls[-1].messages[0].content
    assert any("persona state omitted" in str(line) for line in lines())


async def _app_with_thanks(tmp_path):
    persona = tmp_path / "SOUL.md"
    persona.write_text("be kind", encoding="utf-8")
    app = build_agent(Settings(persona_path=persona, data_dir=tmp_path / "data"))
    session = await app.chat_service.start_session("u1")
    await app.affect.record("u1", EventKind.THANKED, session_id=session.id, source_episodes=("e1",))
    return app, session


async def test_a_failed_summary_lookup_keeps_the_snapshot_words(tmp_path, monkeypatch):
    app, session = await _app_with_thanks(tmp_path)

    async def broken(*args, **kwargs):
        raise RuntimeError("index down")

    monkeypatch.setattr(app.vector_index, "get", broken)
    await app.chat_service.chat(session, "hello")

    block = app.chat_model.calls[-1].messages[0].content
    assert "## Persona state" in block and "Current mood:" in block
    assert "- they thanked you" in block


async def test_an_unexpected_affect_error_omits_the_block_and_the_turn_succeeds(
    tmp_path, monkeypatch
):
    app, session = await _app_with_thanks(tmp_path)

    async def broken(*args, **kwargs):
        raise ValueError("bad snapshot")

    monkeypatch.setattr(app.affect, "snapshot", broken)
    reply = await app.chat_service.chat(session, "hello")

    assert reply.reply
    assert "## Persona state" not in app.chat_model.calls[-1].messages[0].content
