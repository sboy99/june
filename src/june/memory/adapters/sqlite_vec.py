"""Vector side of the SQLite index: `sqlite-vec` `vec0` tables, one per dimension.

`entries.vector_json` stays the source of truth; the `vec0` rows are a derived
index that `sync` rebuilds. Every row shares its rowid with the `entries` row.
"""

import sqlite3

from june.memory.ports import EntryKind, SearchFilter
from june.observability import get_logger

_log = get_logger(__name__)
_TABLE_PREFIX = "vec_entries_"
_KIND_CODES: dict[EntryKind, int] = {"fact": 0, "episode": 1}


def _table(dimensions: int) -> str:
    return f"{_TABLE_PREFIX}{int(dimensions)}"


def try_load(conn: sqlite3.Connection) -> bool:
    """Load `sqlite-vec` into `conn`; log a warning and return False if it cannot load."""
    try:
        import sqlite_vec

        conn.enable_load_extension(True)
        try:
            sqlite_vec.load(conn)
        finally:
            conn.enable_load_extension(False)
        return True
    except (ImportError, AttributeError, sqlite3.Error) as exc:
        _log.warning(
            "sqlite-vec unavailable, falling back to a Python cosine scan: %s", type(exc).__name__
        )
        return False


class VecStore:
    """Keeps the `vec0` tables in step with `entries`; a no-op when `sqlite-vec` is missing.

    Which dimensions have a table is read from `sqlite_master` each time, never cached:
    a rolled-back write must not leave a table the cache still believes in.
    """

    def __init__(self, conn: sqlite3.Connection, *, enabled: bool = True) -> None:
        self.available = enabled and try_load(conn)
        if self.available:
            self._sync(conn)

    def write(
        self,
        conn: sqlite3.Connection,
        rowid: int,
        dimensions: int,
        user_id: str,
        kind: EntryKind,
        active: bool,
        vector_json: str,
    ) -> None:
        if not self.available:
            return
        self.remove(conn, [rowid])
        self._ensure_table(conn, dimensions)
        conn.execute(
            f"INSERT INTO {_table(dimensions)}(rowid, embedding, user_id, kind_code, active) "
            "VALUES (?, vec_f32(?), ?, ?, ?)",
            (rowid, vector_json, user_id, _KIND_CODES[kind], int(active)),
        )

    def remove(self, conn: sqlite3.Connection, rowids: list[int]) -> None:
        if not self.available:
            return
        for dimensions in self._existing_dimensions(conn):
            conn.executemany(
                f"DELETE FROM {_table(dimensions)} WHERE rowid = ?", [(r,) for r in rowids]
            )

    def knn(
        self,
        conn: sqlite3.Connection,
        dimensions: int,
        vector_json: str,
        user_id: str,
        flt: SearchFilter,
        k: int,
    ) -> list[tuple[int, float]]:
        """Nearest `(rowid, cosine similarity)` pairs, best first, for one user."""
        if dimensions not in self._existing_dimensions(conn):
            return []
        sql = (
            f"SELECT rowid, distance FROM {_table(dimensions)} "
            "WHERE embedding MATCH vec_f32(?) AND k = ? AND user_id = ?"
        )
        args: list[object] = [vector_json, k, user_id]
        if flt.kind is not None:
            sql += " AND kind_code = ?"
            args.append(_KIND_CODES[flt.kind])
        if flt.active_only:
            sql += " AND active = 1"
        rows = conn.execute(sql, args).fetchall()
        return [(int(r[0]), 0.0 if r[1] is None else 1.0 - float(r[1])) for r in rows]

    def _ensure_table(self, conn: sqlite3.Connection, dimensions: int) -> None:
        if dimensions in self._existing_dimensions(conn):
            return
        conn.execute(
            f"CREATE VIRTUAL TABLE IF NOT EXISTS {_table(dimensions)} USING vec0("
            "user_id text partition key, kind_code integer, active integer, "
            f"embedding float[{int(dimensions)}] distance_metric=cosine)"
        )

    @staticmethod
    def _existing_dimensions(conn: sqlite3.Connection) -> set[int]:
        rows = conn.execute(
            "SELECT name FROM sqlite_master WHERE type = 'table' AND name GLOB ?",
            (f"{_TABLE_PREFIX}[0-9]*",),
        ).fetchall()
        return {
            int(r[0].removeprefix(_TABLE_PREFIX))
            for r in rows
            if r[0][len(_TABLE_PREFIX) :].isdigit()
        }

    def _sync(self, conn: sqlite3.Connection) -> None:
        """Rebuild vec rows from `vector_json` for entries made while the extension was missing."""
        with conn:
            rows = conn.execute("SELECT DISTINCT embedder_dimensions FROM entries").fetchall()
            for (dimensions,) in rows:
                self._ensure_table(conn, int(dimensions))
            for dimensions in self._existing_dimensions(conn):
                table = _table(dimensions)
                conn.execute(f"DELETE FROM {table} WHERE rowid NOT IN (SELECT rowid FROM entries)")
                conn.execute(
                    f"INSERT INTO {table}(rowid, embedding, user_id, kind_code, active) "
                    "SELECT rowid, vec_f32(vector_json), user_id, "
                    "CASE kind WHEN 'fact' THEN 0 ELSE 1 END, "
                    "CASE WHEN kind = 'fact' AND superseded_by IS NOT NULL THEN 0 ELSE 1 END "
                    f"FROM entries WHERE embedder_dimensions = ? "
                    f"AND rowid NOT IN (SELECT rowid FROM {table})",
                    (dimensions,),
                )
