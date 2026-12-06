from datetime import UTC, datetime, timedelta

import pytest

from june.memory import Forget, Recall, RememberEpisode, RememberFact
from june.memory.adapters.hashing_embedder import HashingEmbedder
from june.memory.adapters.sqlite_index import SqliteVectorIndex
from june.memory.domain import Episode, EpisodeStatus, Fact
from june.memory.ports import HybridHit, SearchFilter
from june.shared import DomainError, FixedClock, PermanentAdapterError, TransientAdapterError

pytestmark = pytest.mark.unit

NOW = datetime(2026, 6, 1, tzinfo=UTC)


def _fact_text(item: Fact | Episode) -> str:
    assert isinstance(item, Fact)
    return item.text


class CountingIds:
    def __init__(self):
        self.count = 0

    def new_id(self):
        self.count += 1
        return f"id{self.count}"


class SpyEmbedder(HashingEmbedder):
    def __init__(self):
        super().__init__()
        self.calls = 0

    async def embed(self, texts, *, role):
        self.calls += 1
        return await super().embed(texts, role=role)


@pytest.fixture
def clock():
    return FixedClock(NOW)


@pytest.fixture
def embedder():
    return SpyEmbedder()


@pytest.fixture
async def index():
    adapter = SqliteVectorIndex(":memory:")
    yield adapter
    adapter.close()


@pytest.fixture
def ids():
    return CountingIds()


@pytest.fixture
def remember_fact(index, embedder, clock, ids):
    return RememberFact(index, embedder, clock, ids)


@pytest.fixture
def remember_episode(index, embedder, clock, ids):
    return RememberEpisode(index, embedder, clock, ids)


@pytest.fixture
def recall(index, embedder, clock):
    return Recall(index, embedder, clock)


async def stored_facts(index, user="u1"):
    return [e.item for e in await index.list(user, SearchFilter(kind="fact"))]


# --- remember fact ---------------------------------------------------------------------------


async def test_remember_fact_stores_and_returns_the_fact(remember_fact, index):
    fact = await remember_fact.execute(
        "u1", "likes green tea", "chat", profile_key="drink", session_id="s1"
    )

    assert fact == Fact(
        id="id1",
        user_id="u1",
        text="likes green tea",
        source="chat",
        created_at=NOW,
        session_id="s1",
        profile_key="drink",
    )
    assert await stored_facts(index) == [fact]


async def test_duplicate_text_returns_existing_and_writes_nothing(remember_fact, index, embedder):
    first = await remember_fact.execute("u1", "Likes  green tea", "chat", session_id="s1")
    calls = embedder.calls

    again = await remember_fact.execute("u1", "likes green TEA", "chat", session_id="s1")

    assert again == first
    assert embedder.calls == calls
    assert len(await stored_facts(index)) == 1


async def test_same_text_for_another_user_is_not_a_duplicate(remember_fact, index):
    await remember_fact.execute("u1", "likes tea", "chat", session_id="s1")
    await remember_fact.execute("u2", "likes tea", "chat", session_id="s1")

    assert len(await stored_facts(index, "u1")) == len(await stored_facts(index, "u2")) == 1


async def test_profile_key_supersedes_the_old_fact_and_keeps_its_vector(remember_fact, index):
    old = await remember_fact.execute(
        "u1", "lives in Paris", "chat", profile_key="city", session_id="s1"
    )
    old_entry = await index.get("u1", old.id)

    new = await remember_fact.execute(
        "u1", "lives in Berlin", "chat", profile_key="City ", session_id="s1"
    )

    updated = await index.get("u1", old.id)
    assert updated.item == old.mark_superseded(new.id)
    assert updated.vector == old_entry.vector
    assert (await index.get("u1", new.id)).item.is_active


async def test_supersede_ignores_other_users_and_other_keys(remember_fact, index):
    other_user = await remember_fact.execute(
        "u2", "lives in Paris", "chat", profile_key="city", session_id="s1"
    )
    other_key = await remember_fact.execute(
        "u1", "likes tea", "chat", profile_key="drink", session_id="s1"
    )

    await remember_fact.execute(
        "u1", "lives in Berlin", "chat", profile_key="city", session_id="s1"
    )

    assert (await index.get("u2", other_user.id)).item.is_active
    assert (await index.get("u1", other_key.id)).item.is_active


@pytest.mark.parametrize(
    "args", [("", "text", "chat"), ("u1", " ", "chat"), ("u1", "text", ""), ("  ", "text", "chat")]
)
async def test_invalid_fact_input_fails_before_any_embedding(remember_fact, embedder, args):
    with pytest.raises(DomainError):
        await remember_fact.execute(*args, session_id="s1")

    assert embedder.calls == 0


# --- remember episode ------------------------------------------------------------------------


async def test_remember_episode_stores_a_pending_episode(remember_episode, index):
    episode = await remember_episode.execute("u1", "we planned a trip", session_id="s1")

    assert (episode.id, episode.created_at, episode.status) == ("id1", NOW, EpisodeStatus.PENDING)
    assert [e.item for e in await index.list("u1", SearchFilter(kind="episode"))] == [episode]


@pytest.mark.parametrize("args", [("u1", " "), ("", "summary")])
async def test_invalid_episode_input_fails_before_any_embedding(remember_episode, embedder, args):
    with pytest.raises(DomainError):
        await remember_episode.execute(*args, session_id="s1")

    assert embedder.calls == 0


# --- recall ----------------------------------------------------------------------------------


async def test_recall_returns_best_match_first_with_scores(remember_fact, recall):
    await remember_fact.execute("u1", "likes green tea", "chat", session_id="s1")
    await remember_fact.execute("u1", "mortgage interest rates", "chat", session_id="s1")

    [top, *rest] = await recall.execute("u1", "green tea")

    assert _fact_text(top.item) == "likes green tea"
    assert top.similarity > 0 and top.recency == 1.0
    assert top.score > 0 and top.score == pytest.approx(top.score * top.recency)
    assert all(_fact_text(m.item) != "mortgage interest rates" for m in rest)


async def test_recall_excludes_superseded_facts(remember_fact, recall):
    await remember_fact.execute("u1", "lives in Paris", "chat", profile_key="city", session_id="s1")
    await remember_fact.execute(
        "u1", "lives in Berlin", "chat", profile_key="city", session_id="s1"
    )

    texts = [_fact_text(m.item) for m in await recall.execute("u1", "lives in")]

    assert texts == ["lives in Berlin"]


async def test_recall_is_scoped_to_the_user(remember_fact, recall):
    await remember_fact.execute("u2", "likes green tea", "chat", session_id="s1")

    assert await recall.execute("u1", "green tea") == []


async def test_newer_memory_beats_older_with_equal_similarity(remember_fact, recall, clock):
    await remember_fact.execute("u1", "likes tea a", "chat", session_id="s1")
    old_id = "id1"
    clock.advance(timedelta(days=90))
    await remember_fact.execute("u1", "likes tea b", "chat", session_id="s1")

    memories = await recall.execute("u1", "likes tea")

    assert [m.item.id for m in memories][0] != old_id
    assert memories[0].recency > memories[1].recency


async def test_recency_can_lift_a_less_similar_newer_memory(remember_fact, recall, clock):
    await remember_fact.execute("u1", "green tea", "chat", session_id="s1")
    clock.advance(timedelta(days=365))
    await remember_fact.execute("u1", "green tea and coffee", "chat", session_id="s1")

    memories = await recall.execute("u1", "green tea", limit=1)

    assert _fact_text(memories[0].item) == "green tea and coffee"


async def test_recall_can_be_restricted_to_a_kind(remember_fact, remember_episode, recall):
    await remember_fact.execute("u1", "likes green tea", "chat", session_id="s1")
    await remember_episode.execute("u1", "talked about green tea", session_id="s1")

    facts = await recall.execute("u1", "green tea", kind="fact")
    episodes = await recall.execute("u1", "green tea", kind="episode")

    assert [_fact_text(m.item) for m in facts] == ["likes green tea"]
    assert [m.item.summary for m in episodes] == ["talked about green tea"]


async def test_recall_respects_limit_and_min_similarity(remember_fact, recall):
    for text in ("green tea one", "green tea two", "green tea three"):
        await remember_fact.execute("u1", text, "chat", session_id="s1")

    assert len(await recall.execute("u1", "green tea", limit=2)) == 2
    # No keyword matches "cup", so the cosine floor decides.
    assert await recall.execute("u1", "cup", min_similarity=1.1) == []
    # A keyword match is kept whatever its cosine similarity.
    assert len(await recall.execute("u1", "green tea", min_similarity=1.1)) == 3


@pytest.mark.parametrize("kwargs", [{"limit": 0}, {"limit": -1}])
async def test_invalid_recall_limit_is_rejected(recall, kwargs):
    with pytest.raises(DomainError):
        await recall.execute("u1", "x", **kwargs)


@pytest.mark.parametrize("args", [("u1", " "), ("", "x")])
async def test_blank_recall_input_is_rejected_before_embedding(recall, embedder, args):
    with pytest.raises(DomainError):
        await recall.execute(*args)

    assert embedder.calls == 0


# --- forget ----------------------------------------------------------------------------------


async def test_forget_by_ids_is_idempotent_and_scoped(remember_fact, index):
    mine = await remember_fact.execute("u1", "a fact", "chat", session_id="s1")
    theirs = await remember_fact.execute("u2", "a fact", "chat", session_id="s1")
    forget = Forget(index)

    await forget.by_ids("u1", [mine.id, "missing"])
    await forget.by_ids("u1", [mine.id])
    await forget.by_ids("u1", [])

    assert await index.get("u1", mine.id) is None
    assert await index.get("u2", theirs.id) is not None


async def test_forget_everything_removes_only_that_user(remember_fact, remember_episode, index):
    await remember_fact.execute("u1", "a fact", "chat", session_id="s1")
    await remember_episode.execute("u1", "an episode", session_id="s1")
    await remember_fact.execute("u2", "a fact", "chat", session_id="s1")

    await Forget(index).everything("u1")

    assert await index.list("u1") == []
    assert len(await index.list("u2")) == 1


# --- errors ----------------------------------------------------------------------------------


@pytest.mark.parametrize("error", [TransientAdapterError("t"), PermanentAdapterError("p")])
async def test_adapter_errors_pass_through_unchanged(clock, error):
    class Failing(HashingEmbedder):
        async def embed(self, texts, *, role):
            raise error

    index = SqliteVectorIndex(":memory:")
    try:
        with pytest.raises(type(error)) as caught:
            await RememberFact(index, Failing(), clock, CountingIds()).execute(
                "u1", "t", "chat", session_id="s1"
            )
        assert caught.value is error
        with pytest.raises(type(error)):
            await Recall(index, Failing(), clock).execute("u1", "q")
    finally:
        index.close()


# --- schema v2 on the write paths ------------------------------------------------------------


async def test_remember_fact_records_the_given_session_and_v2_defaults(remember_fact):
    fact = await remember_fact.execute("u1", "likes tea", "chat", session_id="sess-9")

    assert fact.session_id == "sess-9"
    assert (fact.type.value, fact.importance, fact.confidence) == ("fact", 0.5, 1.0)
    assert (fact.affect, fact.supersedes, fact.source_episode) == (None, None, None)
    assert fact.last_accessed == fact.created_at


async def test_remember_episode_records_the_given_session(remember_episode):
    episode = await remember_episode.execute("u1", "we talked", session_id="sess-9")

    assert episode.session_id == "sess-9"


async def test_superseding_a_fact_sets_both_links(remember_fact, index):
    old = await remember_fact.execute("u1", "lives in Paris", "chat", "city", session_id="s1")

    new = await remember_fact.execute("u1", "lives in Berlin", "chat", "city", session_id="s2")

    assert new.supersedes == old.id
    assert (await index.get("u1", old.id)).item.superseded_by == new.id
    assert (await index.get("u1", new.id)).item.supersedes == old.id


async def test_a_fact_that_supersedes_nothing_has_no_backward_link(remember_fact):
    fact = await remember_fact.execute("u1", "likes tea", "chat", "drink", session_id="s1")

    assert fact.supersedes is None


@pytest.mark.parametrize("session_id", ["", "  "])
async def test_blank_session_id_is_rejected(remember_fact, remember_episode, session_id):
    with pytest.raises(DomainError):
        await remember_fact.execute("u1", "likes tea", "chat", session_id=session_id)
    with pytest.raises(DomainError):
        await remember_episode.execute("u1", "talked", session_id=session_id)


async def test_or_fallback_keyword_hits_must_clear_min_similarity(remember_fact, recall):
    await remember_fact.execute("u1", "likes green tea", "chat", session_id="s1")

    # "coffee" matches nothing, so only the any-word fallback finds the fact.
    assert await recall.execute("u1", "green coffee", min_similarity=1.1) == []
    assert len(await recall.execute("u1", "green coffee")) == 1


class _FixedHybridIndex:
    """A fake index that answers every hybrid search with the same hits."""

    def __init__(self, hits):
        self._hits = hits

    async def hybrid_search(self, *args, **kwargs):
        return self._hits

    async def touch(self, user_id, ids, at):
        return None


async def test_recall_keeps_strict_keyword_hit_below_min_similarity_and_drops_loose_one(
    index, embedder, clock, remember_fact
):
    # Arrange
    await remember_fact.execute("u1", "strict keyword fact", "chat", session_id="s1")
    await remember_fact.execute("u1", "loose keyword fact", "chat", session_id="s1")
    strict, loose = sorted(await index.list("u1"), key=lambda e: e.item.text)[::-1]
    hits = [
        HybridHit(
            entry=entry,
            score=0.1,
            similarity=0.01,
            snippet="s",
            fts_rank=1,
            vector_rank=None,
            fts_strict=is_strict,
        )
        for entry, is_strict in ((strict, True), (loose, False))
    ]
    recall = Recall(_FixedHybridIndex(hits), embedder, clock)

    # Act
    found = await recall.execute("u1", "keyword", min_similarity=0.5)

    # Assert
    assert [m.item.id for m in found] == [strict.item.id]


async def test_remember_fact_supersede_id_marks_the_named_active_fact_superseded():
    from june.memory import RememberFact
    from june.memory.adapters.hashing_embedder import HashingEmbedder
    from june.memory.adapters.sqlite_index import SqliteVectorIndex
    from june.memory.ports import SearchFilter
    from june.shared import FixedClock

    class Ids:
        n = 0

        def new_id(self):
            Ids.n += 1
            return f"t{Ids.n}"

    index = SqliteVectorIndex(":memory:")
    remember = RememberFact(
        index, HashingEmbedder(), FixedClock(datetime(2026, 1, 1, tzinfo=UTC)), Ids()
    )
    old = await remember.execute("u1", "likes tea", "chat", session_id="s")

    new = await remember.execute("u1", "likes coffee", "chat", session_id="s", supersede_id=old.id)
    await remember.execute("u1", "likes juice", "chat", session_id="s", supersede_id="missing")

    items = [e.item for e in await index.list("u1", SearchFilter(kind="fact"))]
    by_id = {item.id: item for item in items}
    assert by_id[old.id].superseded_by == new.id and new.supersedes == old.id
    assert by_id[new.id].is_active and len(items) == 3
    index.close()
