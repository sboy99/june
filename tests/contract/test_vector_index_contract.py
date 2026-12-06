"""One contract suite run against every `VectorIndex` adapter (SHIP-324)."""

from collections.abc import AsyncIterator, Callable
from dataclasses import replace
from datetime import UTC, datetime, timedelta
from pathlib import Path

import pytest

from june.memory import EmbedderInfo, IndexEntry, SearchFilter, VectorIndex
from june.memory.adapters.sqlite_index import SqliteVectorIndex
from june.memory.domain import Affect, Episode, EpisodeStatus, Fact, MemoryType
from june.shared import PermanentAdapterError

pytestmark = pytest.mark.contract

T0 = datetime(2026, 1, 1, tzinfo=UTC)
EMB = EmbedderInfo("emb", "1", 3)
OTHER = EmbedderInfo("emb", "2", 3)
QUERY = (1.0, 0.0, 0.0)

FACTORIES: list[tuple[str, Callable[[Path], VectorIndex]]] = [
    ("sqlite-memory", lambda tmp: SqliteVectorIndex(":memory:")),
    ("sqlite-file", lambda tmp: SqliteVectorIndex(tmp / "memory.db")),
    ("sqlite-no-vec", lambda tmp: SqliteVectorIndex(tmp / "novec.db", use_sqlite_vec=False)),
]


def fact(fid: str, user: str = "u1", age: int = 0, **extra) -> Fact:
    return Fact(
        id=fid,
        user_id=user,
        text=f"text {fid}",
        source="chat",
        created_at=T0 + timedelta(seconds=age),
        **{"session_id": "s1", **extra},
    )


def episode(eid: str, user: str = "u1", age: int = 0, **extra) -> Episode:
    return Episode(
        id=eid,
        user_id=user,
        summary=f"sum {eid}",
        created_at=T0 + timedelta(seconds=age),
        **{"session_id": "s1", **extra},
    )


def entry(item, vector=QUERY, embedder=EMB) -> IndexEntry:
    return IndexEntry(item=item, vector=vector, embedder=embedder)


@pytest.fixture(params=[pytest.param(f, id=name) for name, f in FACTORIES])
async def index(request: pytest.FixtureRequest, tmp_path: Path) -> AsyncIterator[VectorIndex]:
    adapter = request.param(tmp_path)
    yield adapter
    adapter.close()


async def test_get_returns_what_was_stored_and_none_when_missing(index):
    await index.upsert([entry(fact("f1"))])

    assert (await index.get("u1", "f1")).item == fact("f1")
    assert await index.get("u1", "nope") is None


async def test_upsert_replaces_an_entry_with_the_same_user_and_id(index):
    await index.upsert([entry(fact("f1"))])
    await index.upsert([entry(fact("f1", superseded_by="f2"))])

    assert (await index.get("u1", "f1")).item.superseded_by == "f2"
    assert len(await index.list("u1")) == 1


async def test_upsert_stores_every_entry_of_a_batch(index):
    await index.upsert([entry(fact("a")), entry(episode("b")), entry(fact("c"))])

    assert [e.id for e in await index.list("u1")] == ["a", "b", "c"]


async def test_users_never_see_each_others_entries(index):
    await index.upsert([entry(fact("f1")), entry(fact("f1", user="u2"))])

    assert (await index.get("u2", "f1")).user_id == "u2"
    assert [h.entry.user_id for h in await index.search("u1", QUERY, limit=5, embedder=EMB)] == [
        "u1"
    ]
    assert [e.user_id for e in await index.list("u1")] == ["u1"]
    await index.delete("u1", ["f1"])
    assert await index.get("u2", "f1") is not None
    await index.delete_user("u1")
    assert await index.get("u2", "f1") is not None


async def test_search_is_best_first_ties_by_id_and_limited(index):
    await index.upsert(
        [
            entry(fact("far"), (0.0, 1.0, 0.0)),
            entry(fact("b")),
            entry(fact("a")),
            entry(fact("mid"), (1.0, 1.0, 0.0)),
        ]
    )

    hits = await index.search("u1", QUERY, limit=3, embedder=EMB)

    assert [h.entry.id for h in hits] == ["a", "b", "mid"]
    assert all(-1.0 - 1e-6 <= h.score <= 1.0 + 1e-6 for h in hits)


async def test_search_considers_only_entries_of_the_same_embedder(index):
    await index.upsert([entry(fact("old"), embedder=OTHER), entry(fact("new"))])

    hits = await index.search("u1", QUERY, limit=5, embedder=EMB)

    assert [h.entry.id for h in hits] == ["new"]


async def test_search_with_wrong_vector_length_is_permanent(index):
    with pytest.raises(PermanentAdapterError):
        await index.search("u1", (1.0, 0.0), limit=1, embedder=EMB)


async def test_filters_narrow_search_and_list(index):
    done = episode("done", status=EpisodeStatus.CONSOLIDATED)
    await index.upsert(
        [
            entry(fact("live")),
            entry(fact("old", superseded_by="live")),
            entry(episode("pend")),
            entry(done),
        ]
    )

    facts = SearchFilter(kind="fact")
    active = SearchFilter(kind="fact", active_only=True)
    pending = SearchFilter(kind="episode", episode_status=EpisodeStatus.PENDING)

    assert [e.id for e in await index.list("u1", facts)] == ["live", "old"]
    assert [e.id for e in await index.list("u1", active)] == ["live"]
    assert [e.id for e in await index.list("u1", pending)] == ["pend"]
    hits = await index.search("u1", QUERY, limit=9, filter=active, embedder=EMB)
    assert [h.entry.id for h in hits] == ["live"]


async def test_list_is_ordered_by_creation_time_then_id(index):
    await index.upsert([entry(fact("b", age=5)), entry(fact("c", age=1)), entry(fact("a", age=5))])

    assert [e.id for e in await index.list("u1")] == ["c", "a", "b"]


async def test_deletes_are_idempotent(index):
    await index.upsert([entry(fact("f1")), entry(fact("f2"))])

    await index.delete("u1", ["f1", "missing"])
    await index.delete("u1", ["f1"])
    assert [e.id for e in await index.list("u1")] == ["f2"]

    await index.delete_user("u1")
    await index.delete_user("u1")
    assert await index.list("u1") == []


async def test_count_stale_counts_other_embedders_across_users(index):
    await index.upsert(
        [
            entry(fact("a"), embedder=OTHER),
            entry(fact("b", user="u2"), embedder=OTHER),
            entry(fact("c")),
        ]
    )

    assert await index.count_stale(EMB) == 2
    assert await index.count_stale(OTHER) == 1


async def test_updated_entry_keeps_its_vector(index):
    original = entry(fact("f1"), (0.0, 1.0, 0.0))
    await index.upsert([original])

    await index.upsert([replace(original, item=original.item.mark_superseded("f2"))])

    assert (await index.get("u1", "f1")).vector == (0.0, 1.0, 0.0)


@pytest.mark.parametrize("user", ["", "   "])
async def test_blank_user_is_permanent_on_every_method(index, user):
    calls = [
        index.get(user, "x"),
        index.search(user, QUERY, limit=1, embedder=EMB),
        index.list(user),
        index.delete(user, ["x"]),
        index.delete_user(user),
    ]
    for call in calls:
        with pytest.raises(PermanentAdapterError):
            await call


@pytest.mark.parametrize("limit", [0, -1])
async def test_search_limit_below_one_is_permanent(index, limit):
    with pytest.raises(PermanentAdapterError):
        await index.search("u1", QUERY, limit=limit, embedder=EMB)


async def test_schema_v2_fields_round_trip(index):
    later = T0 + timedelta(hours=2)
    rich_fact = fact(
        "f1",
        session_id="sess-1",
        type=MemoryType.PREFERENCE,
        importance=0.8,
        confidence=0.6,
        affect=Affect(valence=-0.5, arousal=0.25, rapport_delta=0.1),
        supersedes="f0",
        source_episode="e1",
        last_accessed=later,
    )
    rich_episode = episode("e1", session_id="sess-1", type=MemoryType.LESSON, importance=0.1)
    await index.upsert([entry(rich_fact), entry(rich_episode)])

    assert (await index.get("u1", "f1")).item == rich_fact
    assert (await index.get("u1", "e1")).item == rich_episode
    assert (await index.get("u1", "f1")).item.last_accessed == later


# --- hybrid search ----------------------------------------------------------------------------


def worded(item_id: str, text: str, user: str = "u1", **extra) -> Fact:
    return Fact(
        id=item_id,
        user_id=user,
        text=text,
        source="chat",
        created_at=T0,
        **{"session_id": "s1", **extra},
    )


async def hybrid(index, text, user="u1", vector=QUERY, limit=5, **kwargs):
    return await index.hybrid_search(user, text, vector, limit=limit, embedder=EMB, **kwargs)


async def test_hybrid_finds_an_exact_word_the_vector_misses(index):
    await index.upsert(
        [
            entry(worded("near", "alpha beta"), (1.0, 0.0, 0.0)),
            entry(worded("target", "error code E_CONN_4521 seen"), (0.0, 0.0, 1.0)),
        ]
    )

    hits = await hybrid(index, "E_CONN_4521")

    assert [h.entry.id for h in hits][0] == "target"
    assert hits[0].fts_rank == 1 and "E_CONN_4521" in hits[0].snippet


async def test_hybrid_hits_carry_rrf_score_ranks_and_similarity(index):
    await index.upsert([entry(worded("both", "tea time"), QUERY), entry(worded("vec", "xyz"))])

    both, vec = await hybrid(index, "tea")

    assert (both.fts_rank, both.vector_rank) == (1, 1)
    assert both.score == pytest.approx(2 / 61)
    assert both.similarity == pytest.approx(1.0)
    assert (vec.fts_rank, vec.vector_rank, vec.snippet) == (None, 2, "")
    assert vec.score == pytest.approx(1 / 62)


async def test_hybrid_keeps_every_entry_in_sync_through_insert_update_and_forget(index):
    await index.upsert([entry(worded("f1", "the user adores pineapple"))])
    assert [h.entry.id for h in await hybrid(index, "pineapple")][0] == "f1"

    await index.upsert([entry(worded("f1", "the user adores mango"), (0.0, 1.0, 0.0))])
    assert all(h.fts_rank is None for h in await hybrid(index, "pineapple"))
    assert (await hybrid(index, "mango"))[0].fts_rank == 1

    await index.delete("u1", ["f1"])
    assert await hybrid(index, "mango") == []
    assert await index.search("u1", (0.0, 1.0, 0.0), limit=5, embedder=EMB) == []


async def test_forgotten_user_never_returns(index):
    await index.upsert([entry(worded("f1", "secret pineapple")), entry(worded("g", "x", "u2"))])

    await index.delete_user("u1")

    assert await hybrid(index, "pineapple") == []
    assert await index.get("u2", "g") is not None


async def test_hybrid_returns_superseded_facts_only_when_the_filter_allows(index):
    await index.upsert(
        [
            entry(worded("old", "likes pineapple", superseded_by="new")),
            entry(worded("new", "likes mango")),
        ]
    )
    active = SearchFilter(active_only=True)

    assert [h.entry.id for h in await hybrid(index, "pineapple", filter=active)] == ["new"]
    everything = await hybrid(index, "pineapple")
    assert {h.entry.id for h in everything} == {"old", "new"}


async def test_hybrid_without_a_filter_includes_superseded_facts(index):
    await index.upsert(
        [
            entry(worded("old", "likes pineapple", superseded_by="new")),
            entry(worded("new", "likes pineapple")),
        ]
    )

    hits = await hybrid(index, "pineapple")

    assert {h.entry.id for h in hits} == {"old", "new"}


async def test_hybrid_never_leaks_across_users(index):
    await index.upsert(
        [entry(worded("mine", "pineapple")), entry(worded("theirs", "pineapple", "u2"))]
    )

    hits = await hybrid(index, "pineapple user_id:u2 u2")

    assert [h.entry.user_id for h in hits] == ["u1"]


HOSTILE = [
    '"',
    '""',
    '"unterminated',
    "-",
    "- -x",
    "NOT",
    "foo NOT bar",
    "NEAR(a b)",
    "NEAR/2",
    "*",
    "pine*",
    "AND OR NOT",
    "content:pineapple",
    "{content tags}: pineapple",
    "^pineapple",
    "(pineapple",
    "pineapple)",
    "'; DROP TABLE entries; --",
    "pineapple\x00mango",
    "\u00e9\u0301 \u4f60\u597d",
    "a " * 5000,
    "   ",
    "",
]


@pytest.mark.parametrize("text", HOSTILE)
async def test_hostile_query_strings_never_raise_or_change_filtering(index, text):
    await index.upsert(
        [entry(worded("mine", "pineapple")), entry(worded("theirs", "pineapple", "u2"))]
    )

    hits = await hybrid(index, text)

    assert {h.entry.user_id for h in hits} <= {"u1"}
    assert len(await index.list("u1")) == 1 and len(await index.list("u2")) == 1


async def test_blank_cleaned_query_uses_the_vector_list_only(index):
    await index.upsert([entry(worded("f1", "pineapple"))])

    hits = await hybrid(index, '- * "')

    assert [(h.fts_rank, h.vector_rank) for h in hits] == [(None, 1)]


async def test_hybrid_stems_english_words(index):
    await index.upsert([entry(worded("f1", "he was running daily"), (0.0, 1.0, 0.0))])

    assert (await hybrid(index, "runs"))[0].fts_rank == 1


async def test_hybrid_respects_filter_and_limit(index):
    await index.upsert(
        [
            entry(worded("f1", "tea")),
            entry(Episode(id="e1", user_id="u1", summary="tea", created_at=T0, session_id="s1")),
            entry(worded("f2", "tea")),
        ]
    )

    only_episodes = await hybrid(index, "tea", filter=SearchFilter(kind="episode"))
    limited = await hybrid(index, "tea", limit=1)

    assert [h.entry.id for h in only_episodes] == ["e1"]
    assert len(limited) == 1


async def test_hybrid_validates_arguments(index):
    with pytest.raises(PermanentAdapterError):
        await index.hybrid_search("", "x", QUERY, limit=1, embedder=EMB)
    with pytest.raises(PermanentAdapterError):
        await index.hybrid_search("u1", "x", QUERY, limit=0, embedder=EMB)
    with pytest.raises(PermanentAdapterError):
        await index.hybrid_search("u1", "x", (1.0,), limit=1, embedder=EMB)


async def test_optimize_keeps_results(index):
    await index.upsert([entry(worded("f1", "pineapple"))])

    await index.optimize()

    assert [h.entry.id for h in await hybrid(index, "pineapple")] == ["f1"]


# --- touch ------------------------------------------------------------------------------------


async def accessed(index, item_id, user="u1"):
    return (await index.get(user, item_id)).item.last_accessed


async def test_touch_sets_last_accessed_on_the_given_ids_only(index):
    await index.upsert([entry(fact("a")), entry(fact("b")), entry(episode("e"))])
    at = T0 + timedelta(days=2)

    await index.touch("u1", ["a", "e"], at)

    assert await accessed(index, "a") == at
    assert await accessed(index, "e") == at
    assert await accessed(index, "b") == T0


async def test_touch_never_moves_last_accessed_backwards_and_is_idempotent(index):
    await index.upsert([entry(fact("a"))])
    late, early = T0 + timedelta(days=5), T0 + timedelta(days=1)

    await index.touch("u1", ["a"], late)
    await index.touch("u1", ["a"], late)
    await index.touch("u1", ["a"], early)

    assert await accessed(index, "a") == late


async def test_touch_compares_times_with_and_without_fractions(index):
    await index.upsert([entry(worded("a", "likes pineapple"))])
    first = T0 + timedelta(days=1, milliseconds=5)
    second = T0 + timedelta(days=1)

    await index.touch("u1", ["a"], first)
    await index.touch("u1", ["a"], second)

    assert await accessed(index, "a") == first
    assert [h.entry.id for h in await hybrid(index, "pineapple")] == ["a"]


async def test_touch_is_scoped_to_the_user_and_ignores_missing_ids(index):
    await index.upsert([entry(fact("a")), entry(fact("a", user="u2"))])

    await index.touch("u1", ["a", "missing"], T0 + timedelta(days=1))

    assert await accessed(index, "a") == T0 + timedelta(days=1)
    assert await accessed(index, "a", user="u2") == T0


async def test_touch_keeps_the_rest_of_the_entry_and_its_searchability(index):
    await index.upsert([entry(worded("a", "likes pineapple", importance=0.9))])

    await index.touch("u1", ["a"], T0 + timedelta(days=1))

    stored = (await index.get("u1", "a")).item
    assert stored == replace(
        worded("a", "likes pineapple", importance=0.9), last_accessed=stored.last_accessed
    )
    assert [h.entry.id for h in await hybrid(index, "pineapple")] == ["a"]


async def test_touch_with_no_ids_is_a_no_op(index):
    await index.upsert([entry(fact("a"))])

    await index.touch("u1", [], T0 + timedelta(days=1))

    assert await accessed(index, "a") == T0


async def test_touch_with_a_blank_user_is_permanent(index):
    with pytest.raises(PermanentAdapterError):
        await index.touch("", ["a"], T0)


async def test_a_stale_upsert_after_touch_does_not_move_last_accessed_back(index):
    await index.upsert([entry(fact("a"))])
    touched = T0 + timedelta(days=3)
    await index.touch("u1", ["a"], touched)

    await index.upsert([entry(fact("a"))])

    assert await accessed(index, "a") == touched


async def test_an_upsert_with_a_later_last_accessed_wins(index):
    await index.upsert([entry(fact("a"))])
    later = T0 + timedelta(days=4)

    await index.upsert([entry(fact("a", last_accessed=later))])

    assert await accessed(index, "a") == later


async def test_a_content_or_tag_change_after_touch_still_updates_search(index):
    await index.upsert([entry(worded("a", "likes pineapple"))])
    await index.touch("u1", ["a"], T0 + timedelta(days=1))

    await index.upsert([entry(worded("a", "likes mango", profile_key="fruitkey"))])

    assert [h.fts_rank for h in await hybrid(index, "pineapple")] == [None]
    assert [h.fts_rank for h in await hybrid(index, "mango")] == [1]
    assert [h.fts_rank for h in await hybrid(index, "fruitkey")] == [1]
