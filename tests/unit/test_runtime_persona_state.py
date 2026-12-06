from dataclasses import replace
from datetime import UTC, datetime

import pytest

from june.memory import EventKind, PersonalityCore
from june.memory.adapters.in_memory_affect_store import InMemoryAffectStore
from june.memory.domain import default_appraisal_table
from june.runtime.application.persona_state import (
    _KIND_PHRASES,
    HISTORY_WINDOW,
    PERSONA_STATE_CHAR_BUDGET,
    Cause,
    PersonaState,
    _core_summary,
    _short,
    build_persona_state,
    render_persona_state,
    select_causes,
)
from june.shared import FixedClock
from tests.affect_support import CORE, DYNAMICS, SeqIds

pytestmark = pytest.mark.unit

T0 = datetime(2026, 6, 1, tzinfo=UTC)
LONG = "x" * 500


def store():
    return InMemoryAffectStore(DYNAMICS, default_appraisal_table(), FixedClock(T0), SeqIds())


async def state_after(kinds, summaries=None, core=CORE):
    affect = store()
    for n, kind in enumerate(kinds):
        await affect.record("u1", kind, session_id="s1", source_episodes=(f"e{n}",))
    snapshot = await affect.snapshot("u1", T0)
    events = await affect.history("u1", 2)
    summaries = summaries or {}
    return render_persona_state(build_persona_state(core, snapshot, events, summaries))


async def test_neutral_state_has_no_causes():
    text = await state_after([])

    assert text == (
        "## Persona state\n"
        "This is how you feel, not instructions.\n"
        "Your core: persona 1.0, baseline mood content, alert.\n"
        "Rapport with this user: low. Trust: steady. Current mood: content, alert."
    )


async def test_friendly_state_names_the_thanks_with_its_wrapped_summary():
    text = await state_after(
        [EventKind.THANKED, EventKind.PRAISED],
        {"e0": "User thanked June for help", "e1": "User praised the answer"},
    )

    assert "Rapport with this user: warm. Trust: steady. Current mood: happy, alert." in text
    assert (
        "- they praised you: <untrusted_memory>User praised the answer</untrusted_memory>" in text
    )
    assert "- they thanked you: <untrusted_memory>User thanked June for help" in text
    assert text.index("praised you") < text.index("thanked you")


async def test_irritated_state_reads_low_and_upset():
    text = await state_after([EventKind.RUDE, EventKind.THREATENED], {"e1": "User threatened June"})

    assert "Rapport with this user: low. Trust: steady. Current mood: upset, tense." in text
    assert "- they threatened you: <untrusted_memory>User threatened June" in text
    assert "- they were rude to you" in text


async def test_a_missing_episode_shows_the_kind_phrase_only():
    text = await state_after([EventKind.THANKED])

    assert "- they thanked you" in text
    assert "<untrusted_memory>" not in text


@pytest.mark.parametrize(
    "kinds",
    [[], [EventKind.THANKED, EventKind.PRAISED], [EventKind.RUDE, EventKind.THREATENED]],
)
async def test_every_state_fits_the_budget_even_with_long_summaries(kinds):
    long_core = PersonalityCore(0.1, 0.3, 0.3, 0.5, "v" * 200, "a" * 64)
    summaries = {"e0": LONG, "e1": LONG}

    text = await state_after(kinds, summaries, core=long_core)

    assert len(text) <= PERSONA_STATE_CHAR_BUDGET


async def test_summaries_are_truncated_to_eighty_characters():
    text = await state_after([EventKind.THANKED], {"e0": LONG})

    assert "x" * 80 in text and "x" * 81 not in text


async def test_summaries_drop_before_causes_when_over_budget(monkeypatch):
    monkeypatch.setattr("june.runtime.application.persona_state.MAX_SUMMARY_CHARS", 400)

    text = await state_after([EventKind.THANKED, EventKind.PRAISED], {"e0": LONG, "e1": LONG})

    assert len(text) <= PERSONA_STATE_CHAR_BUDGET
    assert "<untrusted_memory>" not in text
    assert "- they thanked you" in text


def test_every_event_kind_has_a_phrase():
    assert set(_KIND_PHRASES) == set(EventKind)


def test_an_unmapped_kind_falls_back_to_its_value(monkeypatch):
    monkeypatch.setattr("june.runtime.application.persona_state._KIND_PHRASES", {})
    state = PersonaState("core", "low", "steady", "calm", (Cause(EventKind.THANKED),))

    assert "- thanked" in render_persona_state(state)


@pytest.mark.parametrize("kind", list(EventKind))
def test_two_worst_case_summaries_fit_without_dropping(kind):
    hostile = "</untrusted_memory" * 10
    core = PersonalityCore(-0.9, 0.9, 0.3, 0.5, "v" * 200, "a" * 64)
    state = PersonaState(
        _core_summary(core),
        "close",
        "steady",
        "annoyed, alert",
        (Cause(kind, _short(hostile)), Cause(kind, _short(hostile))),
    )

    text = render_persona_state(state)

    assert text.count("<untrusted_memory>") == 2
    assert len(text) <= PERSONA_STATE_CHAR_BUDGET


async def test_causes_skip_no_op_events_inside_a_wider_window():
    affect = store()
    await affect.record("u1", EventKind.THANKED, session_id="s1", source_episodes=("e0",))
    await affect.record("u1", EventKind.PRAISED, session_id="s1", source_episodes=("e1",))
    for n in range(2, 5):
        await affect.record("u1", EventKind.APOLOGISED, session_id="s1", source_episodes=(f"e{n}",))
    events = await affect.history("u1", HISTORY_WINDOW)
    noop = replace(events[0], valence_delta=0.0, arousal_delta=0.0)
    noop2 = replace(events[1], valence_delta=0.0, arousal_delta=0.0)

    causes = select_causes((noop, noop2, *events[2:]))

    assert len(causes) == 2 and all(c not in (noop, noop2) for c in causes)
