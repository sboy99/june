from datetime import UTC, datetime, timedelta

import pytest

from june.memory import Recall, RememberFact
from june.memory.adapters.hashing_embedder import HashingEmbedder
from june.memory.adapters.sqlite_index import SqliteVectorIndex
from june.memory.domain import Fact, RecallWeights, recall_score
from june.memory.ports import EmbedderInfo, HybridHit, IndexEntry
from june.shared import DomainError, FixedClock, PermanentAdapterError

pytestmark = pytest.mark.unit

NOW = datetime(2026, 6, 1, tzinfo=UTC)
INFO = EmbedderInfo("e", "1", 2)


def make_fact(fid, *, importance=0.5, accessed_days_ago=0, superseded_by=None) -> Fact:
    created = NOW - timedelta(days=100)
    return Fact(
        id=fid,
        user_id="u1",
        text=f"fact {fid}",
        source="chat",
        created_at=created,
        session_id="s1",
        importance=importance,
        last_accessed=NOW - timedelta(days=accessed_days_ago),
        superseded_by=superseded_by,
    )


def hit(item, score=0.01) -> HybridHit:
    entry = IndexEntry(item=item, vector=(1.0, 0.0), embedder=INFO)
    return HybridHit(
        entry=entry, score=score, similarity=0.5, snippet="", fts_rank=1, vector_rank=1
    )


class FakeIndex:
    def __init__(self, hits, *, fail_touch=False):
        self.hits = hits
        self.fail_touch = fail_touch
        self.touched: list[tuple[str, list[str], datetime]] = []

    async def hybrid_search(self, *args, **kwargs):
        return self.hits

    async def touch(self, user_id, ids, at):
        if self.fail_touch:
            raise PermanentAdapterError("boom")
        self.touched.append((user_id, list(ids), at))


def recall_over(index, **kwargs) -> Recall:
    return Recall(index, HashingEmbedder(), FixedClock(NOW), **kwargs)


async def ids_of(recall) -> list[str]:
    return [m.item.id for m in await recall.execute("u1", "q")]


async def test_more_recent_memory_ranks_first_when_relevance_is_equal():
    index = FakeIndex([hit(make_fact("old", accessed_days_ago=60)), hit(make_fact("new"))])

    assert await ids_of(recall_over(index)) == ["new", "old"]


async def test_more_important_memory_ranks_first_when_relevance_is_equal():
    index = FakeIndex(
        [
            hit(make_fact("low", importance=0.1)),
            hit(make_fact("high", importance=0.9)),
        ]
    )

    assert await ids_of(recall_over(index)) == ["high", "low"]


async def test_weights_change_the_order():
    hits = [
        hit(make_fact("recent", accessed_days_ago=0, importance=0.1)),
        hit(make_fact("important", accessed_days_ago=90, importance=1.0)),
    ]

    by_recency = recall_over(FakeIndex(hits), weights=RecallWeights(0.0, 1.0, 0.0))
    by_importance = recall_over(FakeIndex(hits), weights=RecallWeights(0.0, 0.0, 1.0))

    assert await ids_of(by_recency) == ["recent", "important"]
    assert await ids_of(by_importance) == ["important", "recent"]


async def test_half_life_changes_the_recency_term():
    hits = [hit(make_fact("a", accessed_days_ago=30))]

    [short] = await recall_over(FakeIndex(hits), half_life=timedelta(days=30)).execute("u1", "q")
    [long] = await recall_over(FakeIndex(hits), half_life=timedelta(days=300)).execute("u1", "q")

    assert short.recency == pytest.approx(0.5)
    assert long.recency > short.recency


async def test_returned_memory_carries_the_combined_score_and_importance():
    top = 2.0 / 61
    index = FakeIndex([hit(make_fact("a", importance=0.4), score=top)])

    [found] = await recall_over(index).execute("u1", "q")

    expected = recall_score(1.0, 1.0, 0.4, RecallWeights())
    assert found.score == pytest.approx(expected)
    assert found.importance == 0.4


async def test_only_returned_records_are_touched_with_the_clock_time():
    index = FakeIndex([hit(make_fact("a")), hit(make_fact("b"), score=0.001)])

    found = await recall_over(index).execute("u1", "q", limit=1)

    assert [m.item.id for m in found] == ["a"]
    assert index.touched == [("u1", ["a"], NOW)]


async def test_touch_failure_does_not_fail_recall(caplog):
    index = FakeIndex([hit(make_fact("a"))], fail_touch=True)

    with caplog.at_level("WARNING"):
        assert await ids_of(recall_over(index)) == ["a"]

    assert any(record.exc_info for record in caplog.records)


async def test_nothing_is_touched_when_nothing_is_found():
    index = FakeIndex([])

    assert await ids_of(recall_over(index)) == []
    assert index.touched == []


async def test_recall_refreshes_last_accessed_and_a_second_recall_sees_it():
    index = SqliteVectorIndex(":memory:")
    embedder = HashingEmbedder()
    remember = RememberFact(index, embedder, FixedClock(NOW), _Ids())
    await remember.execute("u1", "likes green tea", "chat", session_id="s1")
    later = FixedClock(NOW + timedelta(days=10))
    recall = Recall(index, embedder, later)

    [first] = await recall.execute("u1", "green tea")
    [second] = await recall.execute("u1", "green tea")

    assert first.item.last_accessed == NOW
    assert second.item.last_accessed == later.now()
    assert second.recency > first.recency
    index.close()


class _Ids:
    def __init__(self):
        self.n = 0

    def new_id(self):
        self.n += 1
        return f"id{self.n}"


async def test_superseded_facts_need_include_superseded():
    index = SqliteVectorIndex(":memory:")
    embedder = HashingEmbedder()
    remember = RememberFact(index, embedder, FixedClock(NOW), _Ids())
    await remember.execute("u1", "lives in Paris", "chat", profile_key="city", session_id="s1")
    await remember.execute("u1", "lives in Berlin", "chat", profile_key="city", session_id="s1")
    recall = Recall(index, embedder, FixedClock(NOW))

    active = await recall.execute("u1", "lives in")
    history = await recall.execute("u1", "lives in", include_superseded=True)

    assert [m.item.text for m in active] == ["lives in Berlin"]
    assert {m.item.text for m in history} == {"lives in Paris", "lives in Berlin"}
    index.close()


def test_weights_are_validated_and_normalised():
    weights = RecallWeights(3.0, 1.0, 0.0).normalised()

    assert (weights.relevance, weights.recency, weights.importance) == (0.75, 0.25, 0.0)
    for bad in ((0.0, 0.0, 0.0), (-1.0, 1.0, 1.0), (float("nan"), 1.0, 1.0)):
        with pytest.raises(DomainError):
            RecallWeights(*bad)


def test_recall_score_is_a_weighted_mean_and_clamps_terms():
    weights = RecallWeights(1.0, 1.0, 2.0)

    assert recall_score(1.0, 0.0, 0.5, weights) == pytest.approx(0.5)
    assert recall_score(5.0, 5.0, 5.0, weights) == pytest.approx(1.0)
    assert recall_score(-1.0, -1.0, -1.0, weights) == 0.0
