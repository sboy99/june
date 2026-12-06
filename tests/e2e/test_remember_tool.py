import pytest

from june import agent
from june.agent import build_agent
from june.config import Settings
from june.llm import ChatResponse, Message, ToolCall, Usage
from june.llm.adapters.mock import MockChatModel
from june.runtime import LoopStop

pytestmark = pytest.mark.e2e

MAX_DESCRIPTION_WORDS = 60


class ScriptedModel:
    """Chat model whose script is replaced per scenario, so one app serves many turns."""

    def __init__(self) -> None:
        self.current = MockChatModel([])

    def load(self, *steps) -> MockChatModel:
        self.current = MockChatModel(steps)
        return self.current

    async def complete(self, messages, *, tools=(), max_tokens=None):
        return await self.current.complete(messages, tools=tools, max_tokens=max_tokens)


@pytest.fixture
def model(monkeypatch) -> ScriptedModel:
    scripted = ScriptedModel()
    monkeypatch.setattr(agent, "build_chat_model", lambda _: scripted)
    return scripted


@pytest.fixture
def app(tmp_path, model):
    persona = tmp_path / "SOUL.md"
    persona.write_text("be kind", encoding="utf-8")
    settings = Settings(persona_path=persona, data_dir=tmp_path / "data", user_id="u1")
    return build_agent(settings)


def remember_call(**arguments) -> ChatResponse:
    call = ToolCall("call-1", "remember", arguments)
    return ChatResponse(Message.assistant("", tool_calls=(call,)), "tool_use", Usage(1, 1), "mock")


async def turn(app, model, *steps):
    reply_model = model.load(*steps)
    session = await app.chat_service.start_session("u1")
    reply = await app.chat_service.chat(session, "save that")
    return reply, reply_model


async def save(app, model, **arguments) -> list[str]:
    _, scripted = await turn(app, model, remember_call(**arguments), "saved")
    return [m.content for m in scripted.calls[-1].messages if m.role == "tool"]


async def system_text_of_a_fresh_session(app, model) -> str:
    scripted = model.load("hi")
    session = await app.chat_service.start_session("u1")
    await app.chat_service.chat(session, "hello")
    return scripted.calls[-1].messages[0].content


async def test_a_saved_profile_fact_is_in_the_prompt_of_a_fresh_session(app, model):
    await save(app, model, text="Shadow", profile_key="name")

    system = await system_text_of_a_fresh_session(app, model)

    assert "- name: Shadow" in system


async def test_a_later_value_for_the_same_profile_key_replaces_the_earlier_one(app, model):
    await save(app, model, text="Shadow", profile_key="name")
    await save(app, model, text="Sam", profile_key="name")

    system = await system_text_of_a_fresh_session(app, model)

    assert "- name: Sam" in system and "Shadow" not in system


async def test_a_secret_is_denied_by_the_memory_write_gate_without_ending_the_turn(app, model):
    # The Tool gate lets `remember` through (low risk), so the denial below can only come from
    # the Memory-write gate; its message is the one RememberTool raises for a SafetyDenied.
    secret = "my api_key=sk-abcdef1234567890abcdef1234567890"

    reply, scripted = await turn(app, model, remember_call(text=secret), "saved")

    results = [m.content for m in scripted.calls[-1].messages if m.role == "tool"]
    assert reply.stop is not LoopStop.SAFETY_DENIED
    assert reply.stop is LoopStop.ANSWERED
    assert results and "not saved: the memory safety check denied" in results[0]
    assert await app.vector_index.list("u1") == []


async def test_saving_the_same_fact_twice_stores_it_once(app, model):
    await save(app, model, text="likes tea")
    await save(app, model, text="likes tea")

    entries = await app.vector_index.list("u1")

    assert [entry.item.text for entry in entries] == ["likes tea"]


async def test_a_stored_fact_has_source_agent_and_the_configured_user(app, model):
    await save(app, model, text="likes tea")

    [entry] = await app.vector_index.list("u1")

    assert (entry.item.source, entry.item.user_id) == ("agent", "u1")


@pytest.mark.parametrize(
    "arguments", [{}, {"text": ""}, {"text": "   "}, {"text": None}, {"text": 5}]
)
async def test_missing_or_bad_text_is_a_tool_error_not_a_crash(app, model, arguments):
    results = await save(app, model, **arguments)

    assert results and "invalid arguments" in results[0]
    assert await app.vector_index.list("u1") == []


def test_the_registry_exposes_remember_at_low_risk_with_a_useful_description(app):
    definition = next(d for d in app.tool_registry.definitions if d.name == "remember")

    assert app.tool_registry.risks["remember"] == "low"
    assert len(definition.description.split()) <= MAX_DESCRIPTION_WORDS
    description = definition.description.lower()
    assert all(word in description for word in ("remember", "profile_key", "secret"))


async def test_a_remembered_fact_carries_the_id_of_the_session_it_was_saved_in(app, model):
    model.load(remember_call(text="likes tea"), "saved")
    session = await app.chat_service.start_session("u1")

    await app.chat_service.chat(session, "save that")

    [entry] = await app.vector_index.list("u1")
    assert entry.item.session_id == session.id
