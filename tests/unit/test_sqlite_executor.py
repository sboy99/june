import sqlite3

import pytest

from june.scheduling.adapters.sqlite_common import BUSY_TIMEOUT_SECONDS, SqliteExecutor
from june.shared import PermanentAdapterError

pytestmark = pytest.mark.unit

SCHEMA = "CREATE TABLE IF NOT EXISTS t (id INTEGER PRIMARY KEY, name TEXT);"


async def test_runs_work_against_the_connection_and_commits(tmp_path):
    executor = SqliteExecutor(tmp_path / "x.db", SCHEMA)

    await executor.run(lambda conn: conn.execute("INSERT INTO t (name) VALUES ('a')"))
    names = await executor.run(lambda conn: [r["name"] for r in conn.execute("SELECT * FROM t")])

    assert names == ["a"]
    executor.close()


async def test_translates_sqlite_errors_to_adapter_errors(tmp_path):
    executor = SqliteExecutor(tmp_path / "x.db", SCHEMA)

    with pytest.raises(PermanentAdapterError):
        await executor.run(lambda conn: conn.execute("SELECT * FROM missing"))
    executor.close()


async def test_rolls_back_when_work_fails(tmp_path):
    executor = SqliteExecutor(tmp_path / "x.db", SCHEMA)

    def failing(conn: sqlite3.Connection) -> None:
        conn.execute("INSERT INTO t (name) VALUES ('a')")
        conn.execute("SELECT * FROM missing")

    with pytest.raises(PermanentAdapterError):
        await executor.run(failing)
    count = await executor.run(lambda conn: conn.execute("SELECT COUNT(*) FROM t").fetchone()[0])

    assert count == 0
    executor.close()


def test_opening_a_bad_path_raises_an_adapter_error(tmp_path):
    with pytest.raises(PermanentAdapterError):
        SqliteExecutor(tmp_path / "no" / "such" / "dir" / "x.db", SCHEMA)


def test_uses_the_busy_timeout(tmp_path):
    executor = SqliteExecutor(tmp_path / "x.db", SCHEMA)

    timeout_ms = executor.connection.execute("PRAGMA busy_timeout").fetchone()[0]

    assert timeout_ms == int(BUSY_TIMEOUT_SECONDS * 1000)
    executor.close()
