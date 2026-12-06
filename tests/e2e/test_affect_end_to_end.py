"""A thanked relationship event changes the snapshot and links back to its Episode."""

from datetime import timedelta

import pytest

from june.agent import build_agent
from june.config import Settings
from june.memory import EventKind, MemoryCandidate, MemoryType
from june.memory.domain import Episode
from june.memory.ports import SearchFilter
from june.shared import SystemClock

pytestmark = pytest.mark.e2e


async def test_a_thanked_event_changes_the_snapshot_and_links_to_its_episode(tmp_path):
    persona = tmp_path / "SOUL.md"
    persona.write_text("Version: 7\n\nbe kind", encoding="utf-8")
    app = build_agent(Settings(persona_path=persona, data_dir=tmp_path / "data"))
    before = await app.affect.snapshot("u1", SystemClock().now())

    await app.memory_router.execute(
        MemoryCandidate(
            "u1",
            "Sagar thanked June for the help",
            MemoryType.RELATIONSHIP_EVENT,
            "s1",
            event_kind=EventKind.THANKED,
        )
    )

    now = SystemClock().now()
    after = await app.affect.snapshot("u1", now)
    [event] = await app.affect.history("u1", 5)
    [entry] = await app.vector_index.list("u1", SearchFilter())
    assert after.state.rapport > before.state.rapport
    assert after.mood.valence > before.mood.valence
    assert event.kind is EventKind.THANKED
    assert event.source_episodes == (entry.item.id,)
    assert isinstance(entry.item, Episode)
    later = await app.affect.snapshot("u1", now + timedelta(days=2))
    assert abs(later.mood.valence - 0.1) < abs(after.mood.valence - 0.1)
