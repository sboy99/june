import pytest

from june.composition import build_app
from june.config import Settings
from june.llm import ChatResponse, Message, ToolCall, Usage
from june.llm.adapters.mock import MockChatModel

pytestmark = pytest.mark.e2e


@pytest.fixture
def app(tmp_path):
    persona = tmp_path / "SOUL.md"
    persona.write_text("be kind", encoding="utf-8")
    settings = Settings(persona_path=persona, data_dir=tmp_path / "data", user_id="u1")
    return build_app(settings)


def remember_call(**arguments) -> ChatResponse:
    call = ToolCall("call-1", "remember", arguments)
    return ChatResponse(Message.assistant("", tool_calls=(call,)), "tool_use", Usage(1, 1), "mock")


def script(app, *steps) -> MockChatModel:
    model = MockChatModel(steps)
    object.__setattr__(app.agent_loop, "_model", model)
    return model


async def save(app, **arguments) -> list[str]:
    model = script(app, remember_call(**arguments), "saved")
    session = await app.chat_service.start_session("u1")
    await app.chat_service.chat(session, "save that")
    return [m.content for m in model.calls[-1].messages if m.role == "tool"]


async def system_text_of_a_fresh_session(app) -> str:
    model = script(app, "hi")
    session = await app.chat_service.start_session("u1")
    await app.chat_service.chat(session, "hello")
    return model.calls[-1].messages[0].content


async def test_a_saved_profile_fact_is_in_the_prompt_of_a_fresh_session(app):
    await save(app, text="Shadow", profile_key="name")

    system = await system_text_of_a_fresh_session(app)

    assert "- name: Shadow" in system


async def test_a_later_value_for_the_same_profile_key_replaces_the_earlier_one(app):
    await save(app, text="Shadow", profile_key="name")
    await save(app, text="Sam", profile_key="name")

    system = await system_text_of_a_fresh_session(app)

    assert "- name: Sam" in system and "Shadow" not in system


async def test_a_secret_is_denied_stored_nowhere_and_reported_as_a_tool_error(app):
    results = await save(app, text="my api_key=sk-abcdef1234567890abcdef1234567890")

    assert results and "not saved" in results[0]
    assert await app.vector_index.list("u1") == []


@pytest.mark.parametrize("arguments", [{}, {"text": ""}, {"text": "   "}])
async def test_missing_or_blank_text_is_a_tool_error_not_a_crash(app, arguments):
    results = await save(app, **arguments)

    assert results and "invalid arguments" in results[0]
    assert await app.vector_index.list("u1") == []


def test_the_registry_exposes_remember_at_low_risk_with_a_useful_description(app):
    definition = next(d for d in app.tool_registry.definitions if d.name == "remember")

    assert app.tool_registry.risks["remember"] == "low"
    assert len(definition.description.split()) <= 60
    description = definition.description.lower()
    assert all(word in description for word in ("remember", "profile_key", "secret"))


def test_the_default_sub_agent_allowlist_does_not_include_remember(app):
    assert "remember" not in app.settings.sub_agent_tools
