"""Versioned in-place migration of the SQLite index, tracked by `PRAGMA user_version`.

Version 0 and 1 are the original format (no version was stored); version 2 is the
memory record schema v2. A step rewrites only `item_json` and is safe to repeat.
"""

import json
import sqlite3

from june.memory.domain import DEFAULT_CONFIDENCE, DEFAULT_IMPORTANCE, LEGACY_SESSION_ID, MemoryType
from june.shared import PermanentAdapterError

ORIGINAL_VERSION = 1
CURRENT_VERSION = 2
_USER_VERSION = "PRAGMA user_version"


def upgrade_item_to_v2(raw: str) -> str:
    """Add the schema v2 fields an old item lacks; fields already present are kept."""
    data = json.loads(raw)
    if not isinstance(data, dict):
        raise PermanentAdapterError("index database holds a corrupt entry")
    data.setdefault("session_id", LEGACY_SESSION_ID)
    data.setdefault("type", MemoryType.FACT.value)
    data.setdefault("importance", DEFAULT_IMPORTANCE)
    data.setdefault("confidence", DEFAULT_CONFIDENCE)
    data.setdefault("affect", None)
    data.setdefault("supersedes", None)
    data.setdefault("source_episode", None)
    data.setdefault("last_accessed", data["created_at"])
    return json.dumps(data, ensure_ascii=False)


def _stored_version(conn: sqlite3.Connection) -> int:
    version = int(conn.execute(_USER_VERSION).fetchone()[0])
    if version > CURRENT_VERSION:
        raise PermanentAdapterError("index database was written by a newer version")
    return max(version, ORIGINAL_VERSION)


def _rewrite_items(conn: sqlite3.Connection) -> None:
    rows = conn.execute("SELECT user_id, id, item_json FROM entries").fetchall()
    conn.executemany(
        "UPDATE entries SET item_json = ? WHERE user_id = ? AND id = ?",
        [(upgrade_item_to_v2(raw), user_id, entry_id) for user_id, entry_id, raw in rows],
    )


def migrate(conn: sqlite3.Connection) -> None:
    """Bring the database to `CURRENT_VERSION`; a database already there is not touched."""
    if _stored_version(conn) == CURRENT_VERSION:
        return
    conn.execute("BEGIN IMMEDIATE")
    try:
        if _stored_version(conn) < CURRENT_VERSION:
            _rewrite_items(conn)
            conn.execute(f"{_USER_VERSION} = {CURRENT_VERSION}")
        conn.commit()
    except (ValueError, KeyError, TypeError) as exc:
        conn.rollback()
        raise PermanentAdapterError("index database holds a corrupt entry", cause=exc) from exc
    except BaseException:
        conn.rollback()
        raise
