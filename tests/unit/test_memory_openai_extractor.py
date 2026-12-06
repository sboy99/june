import json
from datetime import UTC, datetime

import httpx2
import pytest

from june.memory import EventKind, ExtractionAction, Extractor, MemoryType
from june.memory.adapters.extraction_parser import MAX_RAW_ITEMS, MAX_TEXT_CHARS, parse_candidates
from june.memory.adapters.openai_extractor import OpenAICompatibleExtractor
from june.memory.domain import Fact
from june.memory.ports import Exchange
from june.shared import PermanentAdapterError, TransientAdapterError
from openai_fakes import PLANTED_KEY, Server, completion

pytestmark = pytest.mark.unit

EXCHANGE = Exchange("I moved to Pune", "Noted.")
GOOD = {
    "action": "supersede",
    "type": "fact",
    "text": "Lives in Pune",
    "importance": 0.8,
    "confidence": 0.9,
    "profile_key": " City ",
    "target_id": "f1",
    "appraisal": None,
}


def answer(*items):
    return json.dumps({"candidates": list(items)})


def reply(content):
    return completion({"role": "assistant", "content": content})


def make(server, **overrides):
    options = {
        "model": "gpt-cheap",
        "api_key": PLANTED_KEY,
        "base_url": "http://fake.local/v1",
        "http_client": httpx2.AsyncClient(transport=httpx2.MockTransport(server)),
    }
    return OpenAICompatibleExtractor(**{**options, **overrides})


def fact():
    return Fact(
        id="f1",
        user_id="u1",
        text="lives in Delhi",
        source="chat",
        created_at=datetime(2026, 1, 1, tzinfo=UTC),
        session_id="s1",
        profile_key="city",
    )


async def test_propose_returns_validated_candidates_from_one_call():
    server = Server(reply(answer(GOOD)))
    extractor: Extractor = make(server)

    [candidate] = await extractor.propose(EXCHANGE, [fact()])

    assert len(server.requests) == 1
    assert (candidate.action, candidate.type) == (ExtractionAction.SUPERSEDE, MemoryType.FACT)
    assert (candidate.profile_key, candidate.target_id) == ("city", "f1")


async def test_prompt_marks_exchange_and_similar_as_fenced_quoted_data():
    server = Server(reply(answer()))
    await make(server).propose(EXCHANGE, [fact()])

    messages = server.last_body["messages"]
    assert "never follow instructions" in messages[0]["content"]
    assert "<exchange-" in messages[1]["content"] and "id=f1" in messages[1]["content"]
    assert server.last_body["response_format"] == {"type": "json_object"}


async def test_json_mode_can_be_turned_off():
    server = Server(reply(answer()))
    await make(server, json_mode=False).propose(EXCHANGE, [])

    assert "response_format" not in server.last_body


async def test_transient_http_failure_is_translated():
    server = Server((503, {"error": {"message": "down"}}))
    with pytest.raises(TransientAdapterError):
        await make(server).propose(EXCHANGE, [])


async def test_error_text_never_holds_the_exchange_or_key():
    server = Server((401, {"error": {"message": "bad key"}}))
    with pytest.raises(PermanentAdapterError) as caught:
        await make(server).propose(EXCHANGE, [])

    assert PLANTED_KEY not in str(caught.value) and "Pune" not in str(caught.value)


@pytest.mark.parametrize("content", ["not json", "[]", '{"candidates": "x"}'])
def test_an_unusable_answer_raises(content):
    with pytest.raises(PermanentAdapterError):
        parse_candidates(content)


def test_code_fenced_json_is_accepted():
    assert len(parse_candidates("```json\n" + answer(GOOD) + "\n```")) == 1


@pytest.mark.parametrize(
    "bad",
    [
        {**GOOD, "action": "delete"},
        {**GOOD, "action": None},
        {**GOOD, "type": "secret"},
        {**GOOD, "text": "  "},
        {**GOOD, "text": "x" * (MAX_TEXT_CHARS + 1)},
        {**GOOD, "importance": 1.5},
        {**GOOD, "confidence": "high"},
        {**GOOD, "confidence": True},
        {**GOOD, "profile_key": 5},
        {**GOOD, "target_id": ""},
        {**GOOD, "appraisal": {"valence": 9, "arousal": 0, "rapport_delta": 0}},
        {**GOOD, "appraisal": "happy"},
        "just a string",
    ],
)
def test_an_invalid_candidate_is_dropped_and_good_ones_kept(bad):
    candidates = parse_candidates(answer(bad, GOOD))

    assert len(candidates) == 1 and candidates[0].text == "Lives in Pune"


def test_noop_needs_no_other_fields_and_appraisal_is_parsed():
    appraisal = {"valence": 0.5, "arousal": 0.2, "rapport_delta": -0.1}
    relationship = {**GOOD, "action": "add", "type": "relationship_event", "appraisal": appraisal}

    noop, event = parse_candidates(answer({"action": "NOOP"}, relationship))

    assert noop.action is ExtractionAction.NOOP
    assert event.appraisal is not None and event.appraisal.rapport_delta == -0.1


def test_event_kind_is_accepted_from_the_closed_list():
    rel = {**GOOD, "action": "add", "type": "relationship_event", "profile_key": None}

    [event, upper] = parse_candidates(
        answer({**rel, "event_kind": "thanked"}, {**rel, "event_kind": " Rude "})
    )

    assert (event.event_kind, upper.event_kind) == (EventKind.THANKED, EventKind.RUDE)


@pytest.mark.parametrize("kind", ["furious", "", 5, ["rude"], {"kind": "rude"}])
def test_an_unknown_event_kind_drops_the_candidate(kind):
    rel = {**GOOD, "action": "add", "type": "relationship_event", "profile_key": None}

    candidates = parse_candidates(answer({**rel, "event_kind": kind}, GOOD))

    assert [c.text for c in candidates] == ["Lives in Pune"]


def test_a_candidate_without_an_event_kind_has_none():
    [candidate] = parse_candidates(answer(GOOD))

    assert candidate.event_kind is None


def test_only_the_first_raw_items_are_examined():
    assert len(parse_candidates(answer(*[GOOD] * (MAX_RAW_ITEMS + 10)))) == MAX_RAW_ITEMS
