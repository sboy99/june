import pytest

from june.llm import ChatResponse, Message, ToolCall, ToolResult, ToolSpec, Usage
from june.runtime import AgentLoop, LoopStop
from june.runtime.application.reply_tone import NEUTRAL_FALLBACK
from tests.tone_support import ScriptedRewriter, make_service

pytestmark = pytest.mark.unit

BAD = "Wow, you idiot, read the docs."
CLEAN = "Here is the answer: use teal."


def steps(lines):
    return [
        (e["decision"], e["reason"])
        for e in lines()
        if e.get("gate") == "end_loop" and "tone" in str(e.get("reason"))
    ]


async def test_clean_reply_passes_untouched(tmp_path, log_output):
    _, lines = log_output
    service, model, _ = make_service(tmp_path, [CLEAN])
    session = await service.start_session("u1")

    reply = await service.chat(session, "colour?")

    assert reply.reply == CLEAN and len(model.calls) == 1
    assert steps(lines) == []


async def test_blocked_reply_is_rewritten_once(tmp_path, log_output):
    _, lines = log_output
    rewriter = ScriptedRewriter(CLEAN)
    service, model, _ = make_service(tmp_path, [BAD], rewriter)
    session = await service.start_session("u1")

    reply = await service.chat(session, "colour?")

    assert (reply.reply, reply.stop) == (CLEAN, LoopStop.ANSWERED)
    assert rewriter.calls == [(BAD, "insult")] and len(model.calls) == 1
    assert steps(lines) == [("deny", "tone blocked: insult"), ("allow", "tone rewritten: insult")]
    assert reply.session.turns[0].reply == CLEAN


async def test_blocked_rewrite_is_regenerated_in_the_neutral_state(tmp_path, log_output):
    _, lines = log_output
    service, model, _ = make_service(tmp_path, [BAD, CLEAN], ScriptedRewriter("You moron."))
    session = await service.start_session("u1")

    reply = await service.chat(session, "colour?")

    assert reply.reply == CLEAN and len(model.calls) == 2
    assert steps(lines)[-1] == ("allow", "tone regenerated: insult")
    assert "Persona state" in model.calls[1].messages[0].content


async def test_failed_rewrite_goes_to_regeneration(tmp_path):
    service, _, _ = make_service(tmp_path, [BAD, CLEAN], ScriptedRewriter(RuntimeError("x")))
    session = await service.start_session("u1")

    assert (await service.chat(session, "colour?")).reply == CLEAN


async def test_everything_blocked_gives_the_neutral_fallback(tmp_path, log_output):
    _, lines = log_output
    service, _, _ = make_service(tmp_path, [BAD, BAD], ScriptedRewriter(BAD))
    session = await service.start_session("u1")

    reply = await service.chat(session, "colour?")

    assert (reply.reply, reply.stop, reply.error_code) == (
        NEUTRAL_FALLBACK,
        LoopStop.ANSWERED,
        None,
    )
    reasons = [s[1] for s in steps(lines)]
    assert reasons == ["tone blocked: insult"] * 3 + ["tone fallback: insult"]
    assert BAD not in str(lines())


async def test_failed_regeneration_gives_the_fallback(tmp_path):
    service, _, _ = make_service(tmp_path, [BAD], ScriptedRewriter(BAD))  # script runs out
    session = await service.start_session("u1")

    assert (await service.chat(session, "colour?")).reply == NEUTRAL_FALLBACK


async def test_judge_failure_fails_open(tmp_path):
    from june.safety import EndLoopGate, LengthClassifier, ToneClassifier

    class Broken:
        async def judge(self, subject, question):
            raise RuntimeError("down")

    service, _, _ = make_service(tmp_path, [CLEAN])
    service._tone_guard = service._reply_guard = EndLoopGate(
        LengthClassifier(), tone_classifier=ToneClassifier(), tone_judge=Broken()
    )
    session = await service.start_session("u1")

    assert (await service.chat(session, "colour?")).reply == CLEAN


class ExplodingAffect:
    async def snapshot(self, *args):
        raise AssertionError("affect store read")

    history = record = snapshot


async def test_emotions_off_uses_the_neutral_block_and_never_reads_the_store(tmp_path):
    service, model, _ = make_service(tmp_path, [CLEAN], emotions_enabled=False)
    service._affect = ExplodingAffect()
    session = await service.start_session("u1")

    reply = await service.chat(session, "colour?")

    system = model.calls[0].messages[0].content
    assert reply.reply == CLEAN
    assert "## Persona state" in system and "Recent causes" not in system


async def test_reply_with_a_secret_is_redacted_before_the_tone_flow(tmp_path):
    service, _, _ = make_service(tmp_path, ["key sk-planted-secret-1234567890 ok"])
    session = await service.start_session("u1")

    assert "sk-planted" not in (await service.chat(session, "x")).reply


class CountingTools:
    """A `ToolRunner` that counts how often its one tool ran."""

    specs = (ToolSpec("side_effect", "does something"),)

    def __init__(self):
        self.runs = 0

    async def run(self, call):
        self.runs += 1
        return ToolResult(call.id, "done")


async def test_tool_calling_first_run_is_not_regenerated(tmp_path):
    service, model, _ = make_service(
        tmp_path,
        [
            ChatResponse(
                Message.assistant("", tool_calls=(ToolCall("c1", "side_effect", {}),)),
                "tool_use",
                Usage(1, 1),
                "mock",
            ),
            BAD,
            CLEAN,  # would be used by a regeneration; it must stay unused
        ],
        ScriptedRewriter(RuntimeError("x")),
    )
    tools = CountingTools()
    rewriter = service._rewriter
    service = service.with_agent_loop(AgentLoop(model, tools))
    service._rewriter = rewriter
    session = await service.start_session("u1")

    reply = await service.chat(session, "colour?")

    assert reply.reply == NEUTRAL_FALLBACK
    assert tools.runs == 1 and len(model.calls) == 2
