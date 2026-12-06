"""The FTS5 skill index: shared database, sync by the skill store, rebuild after a failure."""

import sqlite3
from datetime import UTC, datetime

import pytest

from june.memory.adapters.file_skill_store import FileSkillStore
from june.memory.adapters.sqlite_index import SqliteVectorIndex
from june.memory.adapters.sqlite_skill_index import SqliteSkillIndex
from june.memory.domain import Skill
from june.shared import PermanentAdapterError

pytestmark = pytest.mark.unit

T0 = datetime(2026, 1, 1, tzinfo=UTC)


def skill(name: str, description: str) -> Skill:
    return Skill(name=name, description=description, steps=("go",), created_at=T0)


class FlakyIndex:
    """Fails its first `upsert`, then behaves like the real index."""

    def __init__(self, inner: SqliteSkillIndex) -> None:
        self._inner = inner
        self.fail_next = True

    async def upsert(self, item: Skill) -> None:
        if self.fail_next:
            self.fail_next = False
            raise PermanentAdapterError("index down")
        await self._inner.upsert(item)

    async def delete(self, name: str) -> None:
        await self._inner.delete(name)

    async def replace_all(self, skills) -> None:
        await self._inner.replace_all(skills)

    async def search(self, query: str, *, limit: int) -> list[str]:
        return await self._inner.search(query, limit=limit)


async def test_skills_table_lives_in_the_memory_database_next_to_entries(tmp_path):
    path = tmp_path / "memory.db"
    memory = SqliteVectorIndex(path)
    skills = SqliteSkillIndex(path)
    await skills.upsert(skill("deploy", "push to production"))

    with sqlite3.connect(path) as conn:
        names = {row[0] for row in conn.execute("SELECT name FROM sqlite_master")}
    memory.close()
    skills.close()

    assert {"entries", "entries_fts", "skills"} <= names


async def test_skill_index_survives_a_reopen(tmp_path):
    path = tmp_path / "memory.db"
    first = SqliteSkillIndex(path)
    await first.upsert(skill("deploy", "push to production"))
    first.close()

    second = SqliteSkillIndex(path)
    found = await second.search("production", limit=5)
    second.close()

    assert found == ["deploy"]


async def test_failed_index_write_keeps_the_file_and_the_next_search_rebuilds(tmp_path):
    index = FlakyIndex(SqliteSkillIndex(":memory:"))
    store = FileSkillStore(tmp_path / "skills", index)
    await store.search("warm up")  # index is now in step

    await store.save(skill("deploy", "push to production"))  # index write fails, file is kept

    assert await store.get("deploy") is not None
    assert await store.search("production") == ["deploy"]
