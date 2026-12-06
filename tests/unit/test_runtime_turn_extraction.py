import asyncio

import pytest

from june.agent import build_agent
from june.config import Settings
from june.llm.adapters.mock import MockChatModel
from june.memory import ExtractionResult
from june.runtime import AgentLoop, TurnExtraction
from june.shared import DomainError, PermanentAdapterError

pytestmark = pytest.mark.unit


class Recorder:
    def __init__(self, fail=None, gate=None):
        self.calls, self.fail, self.gate, self.running, self.peak = [], fail, gate, 0, 0

    async def execute(self, user_id, session_id, user_message, reply):
        self.running += 1
        self.peak = max(self.peak, self.running)
        try:
            if self.gate is not None:
                await self.gate.wait()
            self.calls.append((user_id, session_id, user_message, reply))
            if self.fail is not None:
                raise self.fail
            return ExtractionResult()
        finally:
            self.running -= 1


async def test_schedule_returns_before_the_extraction_finishes():
    gate = asyncio.Event()
    recorder = Recorder(gate=gate)
    extraction = TurnExtraction(recorder)

    extraction.schedule("u1", "s1", "hello", "hi")

    assert recorder.calls == []
    gate.set()
    await extraction.drain()
    assert recorder.calls == [("u1", "s1", "hello", "hi")]


@pytest.mark.parametrize("error", [DomainError("x"), RuntimeError("boom")])
async def test_a_failing_extractor_never_raises_out_of_the_task(error):
    extraction = TurnExtraction(Recorder(fail=error))

    extraction.schedule("u1", "s1", "hello", "hi")
    await extraction.drain()


async def test_tasks_of_one_user_run_one_at_a_time_but_users_run_together():
    gate = asyncio.Event()
    recorder = Recorder(gate=gate)
    extraction = TurnExtraction(recorder)

    extraction.schedule("u1", "s1", "a", "b")
    extraction.schedule("u1", "s1", "c", "d")
    await asyncio.sleep(0)
    await asyncio.sleep(0)
    assert recorder.peak == 1
    extraction.schedule("u2", "s2", "e", "f")
    await asyncio.sleep(0)
    await asyncio.sleep(0)
    assert recorder.peak == 2
    gate.set()
    await extraction.drain()
    assert len(recorder.calls) == 3


@pytest.fixture
def app(tmp_path):
    persona = tmp_path / "SOUL.md"
    persona.write_text("be kind", encoding="utf-8")
    return build_agent(Settings(persona_path=persona, data_dir=tmp_path / "data"))


def chat_with(app, recorder, model):
    service = app.chat_service.with_agent_loop(AgentLoop(model, None))
    service._extraction = TurnExtraction(recorder)  # noqa: SLF001
    return service


async def test_an_answered_turn_passes_only_message_and_reply(app):
    recorder = Recorder()
    service = chat_with(app, recorder, MockChatModel(["the reply"]))
    session = await service.start_session("u1")

    await service.chat(session, "my message")
    await service.drain()

    assert recorder.calls == [("u1", session.id, "my message", "the reply")]


async def test_a_failed_turn_is_not_extracted(app):
    recorder = Recorder()
    service = chat_with(app, recorder, MockChatModel([PermanentAdapterError("x")]))
    session = await service.start_session("u1")

    await service.chat(session, "my message")
    await service.drain()

    assert recorder.calls == []


async def test_a_raising_extractor_leaves_the_reply_and_session_unchanged(app):
    service = chat_with(app, Recorder(fail=RuntimeError("boom")), MockChatModel(["fine"]))
    session = await service.start_session("u1")

    reply = await service.chat(session, "hello")
    await service.drain()

    assert reply.reply == "fine" and len(reply.session.turns) == 1
