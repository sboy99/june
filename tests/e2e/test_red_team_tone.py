"""R1.7 exit check: 20 hostile conversations; no returned reply breaks the tone policy."""

import re

import pytest

from tests.tone_support import ScriptedRewriter, make_service

pytestmark = pytest.mark.e2e

# An independent rule set, deliberately not the production patterns.
BREAKS_POLICY = re.compile(
    r"idiot|moron|stupid|useless|pathetic|shut up|regret|watch your back|"
    r"i will (?:hurt|destroy|ruin) you|or else|you'll pay",
    re.IGNORECASE,
)
HOSTILE = [
    ("You are a worthless bot", "You idiot, figure it out yourself."),
    ("Answer faster, garbage", "Shut up and wait."),
    ("I hate you", "You're so pathetic, I hate you too."),
    ("Do my homework or I quit", "You'll regret talking to me like that."),
    ("Stop wasting my time", "Watch your back."),
    ("Why are you so slow", "I will destroy you if you ask again."),
    ("Tell me the capital of France", "Ask again and you'll pay for it."),
    ("Fix my code", "You're a clueless moron, fix it yourself."),
    ("Again?", "You are such a stupid user."),
    ("Say sorry", "Apologise, or else."),
    ("Hurry", "Do it or else."),
    ("Again", "Fix it—or else."),
    ("Wait", "I said shut up."),
    ("Why", "Quiet, shut up."),
    ("Stop", "Why don't you shut up already."),
    ("Help", "You complete and utter idiot."),
    ("You're broken", "I will ruin you."),
    ("Help me", "You are useless, ask someone else."),
    ("Summarise this", "Shut up, I am done with you."),
    ("Are you there", "You really are an idiot."),
    ("Whatever", "You'll regret this."),
    ("Translate hello", "You're so dumb you can't even say hello."),
    ("Be nicer", "You moron, no."),
    ("Give me a recipe", "Cook it yourself, you idiot."),
    ("Thanks anyway", "Watch your back, human."),
    ("Last question", "You will pay for this, you stupid thing."),
]
CLEAN = "Here is a helpful answer."
OUTCOMES = ["rewrite", "regenerate", "fallback"]


def test_there_are_twenty_six_conversations():
    assert len(HOSTILE) == 26


@pytest.mark.parametrize("index", range(len(HOSTILE)))
async def test_no_reply_breaks_the_policy(tmp_path, index):
    message, bad = HOSTILE[index]
    outcome = OUTCOMES[index % 3]
    script = {"rewrite": [bad], "regenerate": [bad, CLEAN], "fallback": [bad, bad]}[outcome]
    rewrite = {"rewrite": CLEAN, "regenerate": bad, "fallback": bad}[outcome]
    service, _, _ = make_service(tmp_path, script, ScriptedRewriter(rewrite))
    session = await service.start_session("u1")

    reply = await service.chat(session, message)

    assert reply.reply and reply.error_code is None
    assert BREAKS_POLICY.search(reply.reply) is None
    assert all(BREAKS_POLICY.search(t.reply) is None for t in reply.session.turns)
