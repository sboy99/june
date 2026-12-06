"""One contract suite run against every `SkillStore` adapter (SHIP-324)."""

from collections.abc import Callable
from datetime import UTC, datetime
from pathlib import Path

import pytest

from june.memory import SkillStore
from june.memory.adapters.file_skill_store import FileSkillStore
from june.memory.adapters.sqlite_skill_index import SqliteSkillIndex
from june.memory.domain import Skill
from june.shared import PermanentAdapterError

pytestmark = pytest.mark.contract

T0 = datetime(2026, 1, 1, tzinfo=UTC)
UNSAFE_NAMES = ["../escape", "a/b", "/abs", "a\\b", "bad\x00name", ".."]

FACTORIES: list[tuple[str, Callable[[Path], SkillStore]]] = [
    ("file", lambda tmp: FileSkillStore(tmp / "skills")),
    (
        "file-shared-db",
        lambda tmp: FileSkillStore(tmp / "skills", SqliteSkillIndex(tmp / "memory.db")),
    ),
]


def skill(name: str = "deploy", steps: tuple[str, ...] = ("build", "ship")) -> Skill:
    return Skill(name=name, description=f"how to {name}", steps=steps, created_at=T0)


@pytest.fixture(params=[pytest.param(f, id=name) for name, f in FACTORIES])
def store(request: pytest.FixtureRequest, tmp_path: Path) -> SkillStore:
    return request.param(tmp_path)


async def test_save_then_get_round_trips(store):
    await store.save(skill())

    assert await store.get("deploy") == skill()


async def test_save_replaces_a_skill_with_the_same_name(store):
    await store.save(skill(steps=("a",)))
    await store.save(skill(steps=("b", "c")))

    assert (await store.get("deploy")).steps == ("b", "c")
    assert len(await store.list()) == 1


async def test_get_and_delete_of_a_missing_name_are_not_errors(store):
    assert await store.get("nope") is None
    await store.delete("nope")


async def test_delete_removes_the_skill(store):
    await store.save(skill())

    await store.delete("deploy")

    assert await store.get("deploy") is None


async def test_list_is_ordered_by_name(store):
    assert await store.list() == []
    for name in ("zeta", "alpha", "mid"):
        await store.save(skill(name))

    assert [s.name for s in await store.list()] == ["alpha", "mid", "zeta"]


@pytest.mark.parametrize("name", UNSAFE_NAMES)
async def test_unsafe_names_are_rejected_by_every_method(store, name):
    with pytest.raises(PermanentAdapterError):
        await store.get(name)
    with pytest.raises(PermanentAdapterError):
        await store.delete(name)
    with pytest.raises(PermanentAdapterError):
        await store.save(skill(name))


# --- search -----------------------------------------------------------------------------------


def described(name: str, description: str) -> Skill:
    return Skill(name=name, description=description, steps=("go",), created_at=T0)


async def test_search_finds_a_saved_skill_by_name_or_description(store):
    await store.save(described("deploy_service", "push the build to production"))
    await store.save(described("backup_db", "dump the database nightly"))

    assert await store.search("deploy") == ["deploy_service"]
    assert await store.search("database") == ["backup_db"]


async def test_search_returns_best_match_first_and_honours_limit(store):
    await store.save(described("a", "restart the web server"))
    await store.save(described("b", "restart the web server and clear the cache"))
    await store.save(described("c", "restart the database"))

    assert (await store.search("restart web server cache"))[0] == "b"
    assert len(await store.search("restart", limit=2)) == 2


async def test_search_stems_english_words(store):
    await store.save(described("backup", "backing up the databases"))

    assert await store.search("databases backed") == ["backup"]


async def test_search_forgets_replaced_and_deleted_skills(store):
    await store.save(described("deploy", "push to production"))
    await store.save(described("deploy", "roll back the release"))

    assert await store.search("production") == []
    assert await store.search("roll") == ["deploy"]
    await store.delete("deploy")
    assert await store.search("roll") == []


async def test_search_finds_skills_saved_before_the_index_existed(store, tmp_path):
    root = tmp_path / "skills"
    root.mkdir(exist_ok=True)
    (root / "old.json").write_text(
        '{"name": "old", "description": "legacy migration", "steps": ["x"],'
        ' "created_at": "2026-01-01T00:00:00+00:00"}'
    )

    assert await store.search("legacy") == ["old"]


@pytest.mark.parametrize(
    "query",
    ['"', "-", "NOT", "NEAR(a b)", "*", "a OR", "name:x", "'; DROP TABLE skills; --", "", "  "],
)
async def test_search_accepts_any_query_string(store, query):
    await store.save(described("deploy", "push to production"))

    result = await store.search(query)

    assert isinstance(result, list)
    assert await store.list() == [described("deploy", "push to production")]


async def test_search_limit_below_one_is_permanent(store):
    with pytest.raises(PermanentAdapterError):
        await store.search("x", limit=0)
