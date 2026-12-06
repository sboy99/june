"""`VectorIndex` adapter on SQLite: exact cosine search over one user's rows."""

import asyncio
import json
import math
import sqlite3
import threading
from collections.abc import Callable, Sequence
from datetime import UTC, datetime
from functools import partial
from pathlib import Path
from typing import Any

from june.memory.adapters.sqlite_codec import item_from_json, item_to_json
from june.memory.adapters.sqlite_fts import clean_query, content_and_tags, fts_search
from june.memory.adapters.sqlite_migration import migrate
from june.memory.adapters.sqlite_startup import configure_connection
from june.memory.adapters.sqlite_vec import VecStore
from june.memory.domain import Episode, Fact, reciprocal_rank_fusion
from june.memory.ports import (
    EmbedderInfo,
    HybridHit,
    IndexEntry,
    SearchFilter,
    SearchHit,
    Vector,
)
from june.observability import get_logger
from june.shared import AdapterError, DomainError, PermanentAdapterError, TransientAdapterError
from june.shared.helpers import require_adapter_text

_TABLES = """
CREATE TABLE IF NOT EXISTS entries (
    user_id TEXT NOT NULL,
    id TEXT NOT NULL,
    kind TEXT NOT NULL,
    created_at TEXT NOT NULL,
    superseded_by TEXT,
    status TEXT,
    item_json TEXT NOT NULL,
    vector_json TEXT NOT NULL,
    embedder_name TEXT NOT NULL,
    embedder_version TEXT NOT NULL,
    embedder_dimensions INTEGER NOT NULL,
    PRIMARY KEY (user_id, id)
);
CREATE INDEX IF NOT EXISTS entries_user_kind ON entries (user_id, kind);
"""
_VIEWS = """
-- Read-only views for inspecting the database; the application reads `entries`.
DROP VIEW IF EXISTS facts;
CREATE VIEW facts AS
SELECT user_id, id, created_at, superseded_by,
       json_extract(item_json, '$.text') AS text,
       json_extract(item_json, '$.profile_key') AS profile_key,
       json_extract(item_json, '$.source') AS source,
       json_extract(item_json, '$.session_id') AS session_id,
       json_extract(item_json, '$.type') AS type,
       json_extract(item_json, '$.importance') AS importance,
       json_extract(item_json, '$.confidence') AS confidence,
       json_extract(item_json, '$.supersedes') AS supersedes,
       json_extract(item_json, '$.source_episode') AS source_episode,
       json_extract(item_json, '$.last_accessed') AS last_accessed
FROM entries WHERE kind = 'fact';
DROP VIEW IF EXISTS episodes;
CREATE VIEW episodes AS
SELECT user_id, id, created_at, status,
       json_extract(item_json, '$.summary') AS summary,
       json_extract(item_json, '$.session_id') AS session_id,
       json_extract(item_json, '$.type') AS type,
       json_extract(item_json, '$.importance') AS importance,
       json_extract(item_json, '$.confidence') AS confidence,
       json_extract(item_json, '$.supersedes') AS supersedes,
       json_extract(item_json, '$.source_episode') AS source_episode,
       json_extract(item_json, '$.last_accessed') AS last_accessed
FROM entries WHERE kind = 'episode';
"""
_BUSY_MARKERS = ("locked", "busy")
HYBRID_CANDIDATES = 50
KNN_MARGIN = 16
TOUCH_BATCH = 500
SCAN_EXACT_MAX = 5000
_log = get_logger(__name__)
_ListQuery = list[IndexEntry]
_Rows = list[sqlite3.Row]
_Ids = list[str]
_RowScores = list[tuple[sqlite3.Row, float]]
_Hybrids = list[HybridHit]


def _translate(exc: sqlite3.Error) -> AdapterError:
    text = f"sqlite index failed: {type(exc).__name__}"
    if isinstance(exc, sqlite3.OperationalError) and any(
        marker in str(exc).lower() for marker in _BUSY_MARKERS
    ):
        return TransientAdapterError(text, cause=exc)
    return PermanentAdapterError(text, cause=exc)


def _row_to_entry(row: sqlite3.Row) -> IndexEntry:
    try:
        return IndexEntry(
            item=item_from_json(row["kind"], row["item_json"]),
            vector=tuple(json.loads(row["vector_json"])),
            embedder=EmbedderInfo(
                name=row["embedder_name"],
                version=row["embedder_version"],
                dimensions=row["embedder_dimensions"],
            ),
        )
    except (ValueError, KeyError, TypeError, DomainError) as exc:
        raise PermanentAdapterError("stored index entry is corrupt", cause=exc) from exc


_COLUMNS = (
    "user_id, id, kind, created_at, superseded_by, status, item_json, vector_json, "
    "embedder_name, embedder_version, embedder_dimensions, content, tags"
)
_UPSERT_SQL = (
    f"INSERT INTO entries ({_COLUMNS}) VALUES ({','.join('?' * 13)}) "
    "ON CONFLICT (user_id, id) DO UPDATE SET "
    + ", ".join(f"{c} = excluded.{c}" for c in _COLUMNS.split(", ")[2:] if c != "item_json")
    + ", item_json = json_set(excluded.item_json, '$.last_accessed', "
    "CASE WHEN julianday(json_extract(entries.item_json, '$.last_accessed')) "
    "> julianday(json_extract(excluded.item_json, '$.last_accessed')) "
    "THEN json_extract(entries.item_json, '$.last_accessed') "
    "ELSE json_extract(excluded.item_json, '$.last_accessed') END)"
)


def _entry_to_params(entry: IndexEntry) -> tuple[Any, ...]:
    item = entry.item
    content, tags = content_and_tags(item)
    return (
        entry.user_id,
        entry.id,
        entry.kind,
        item.created_at.isoformat(),
        item.superseded_by if isinstance(item, Fact) else None,
        item.status.value if isinstance(item, Episode) else None,
        item_to_json(item),
        json.dumps(list(entry.vector)),
        entry.embedder.name,
        entry.embedder.version,
        entry.embedder.dimensions,
        content,
        tags,
    )


def _filter_sql(flt: SearchFilter | None) -> tuple[str, list[Any]]:
    flt = flt or SearchFilter()
    clauses: list[str] = []
    params: list[Any] = []
    if flt.kind is not None:
        clauses.append("kind = ?")
        params.append(flt.kind)
    if flt.active_only:
        clauses.append("(kind != 'fact' OR superseded_by IS NULL)")
    if flt.episode_status is not None:
        clauses.append("(kind != 'episode' OR status = ?)")
        params.append(flt.episode_status.value)
    return "".join(f" AND {clause}" for clause in clauses), params


def _write_many(conn: sqlite3.Connection, sql: str, rows: Sequence[tuple[Any, ...]]) -> None:
    conn.executemany(sql, rows)


def _cosine(a: Vector, b: Vector) -> float:
    norm = math.sqrt(sum(x * x for x in a)) * math.sqrt(sum(y * y for y in b))
    if norm == 0.0:
        return 0.0
    score = sum(x * y for x, y in zip(a, b, strict=True)) / norm
    return max(-1.0, min(1.0, score))


def _check_query(user_id: str, vector: Vector, limit: int, embedder: EmbedderInfo) -> None:
    require_adapter_text(user_id, "user id")
    if limit < 1:
        raise PermanentAdapterError("limit must be at least 1")
    if len(vector) != embedder.dimensions:
        raise PermanentAdapterError("query vector length must equal embedder dimensions")
    if not all(math.isfinite(x) for x in vector):
        raise PermanentAdapterError("query vector values must be finite")


def _by_score_then_id(item: tuple[float, str, int]) -> tuple[float, str]:
    return (-item[0], item[1])


def _same_embedder(row: sqlite3.Row, embedder: EmbedderInfo) -> bool:
    return bool(
        row["embedder_name"] == embedder.name
        and row["embedder_version"] == embedder.version
        and row["embedder_dimensions"] == embedder.dimensions
    )


def _select_rows(
    conn: sqlite3.Connection, user_id: str, flt: SearchFilter | None, embedder: EmbedderInfo | None
) -> _Rows:
    extra, params = _filter_sql(flt)
    sql = "SELECT * FROM entries WHERE user_id = ?"
    args: list[Any] = [user_id]
    if embedder is not None:
        sql += " AND embedder_name = ? AND embedder_version = ? AND embedder_dimensions = ?"
        args += [embedder.name, embedder.version, embedder.dimensions]
    sql += extra + " ORDER BY created_at, id"
    return conn.execute(sql, [*args, *params]).fetchall()


def _scan_hits(
    conn: sqlite3.Connection,
    user_id: str,
    vector: Vector,
    limit: int,
    flt: SearchFilter,
    embedder: EmbedderInfo,
) -> _RowScores:
    """Exact cosine scan in Python: the fallback and the path for filters `vec0` cannot apply."""
    rows = _select_rows(conn, user_id, flt, embedder)
    scored = [(row, _cosine(vector, tuple(json.loads(row["vector_json"])))) for row in rows]
    scored.sort(key=lambda pair: (-pair[1], pair[0]["id"]))
    return scored[:limit]


class SqliteVectorIndex:
    """One SQLite connection guarded by a lock; every call runs in a worker thread.

    Keyword search (FTS5) and, when `sqlite-vec` loads, vector search are kept in the
    same file and written in the same transaction as the entry itself.
    `use_sqlite_vec=False` forces the Python cosine scan (as when the extension is missing).
    """

    def __init__(self, path: Path | str, *, use_sqlite_vec: bool = True) -> None:
        self._lock = threading.Lock()
        try:
            self._conn = sqlite3.connect(str(path), check_same_thread=False)
            self._conn.row_factory = sqlite3.Row
            configure_connection(self._conn)
            self._conn.executescript(_TABLES)
            migrate(self._conn)
            self._conn.executescript(_VIEWS)
            self._vec = VecStore(self._conn, enabled=use_sqlite_vec)
        except sqlite3.Error as exc:
            raise _translate(exc) from exc

    def close(self) -> None:
        with self._lock:
            self._conn.close()

    async def upsert(self, entries: Sequence[IndexEntry]) -> None:
        rows = [(entry, _entry_to_params(entry)) for entry in entries]
        await self._run(lambda conn: self._write_entries(conn, rows))

    async def get(self, user_id: str, entry_id: str) -> IndexEntry | None:
        require_adapter_text(user_id, "user id")
        sql = "SELECT * FROM entries WHERE user_id = ? AND id = ?"
        rows = await self._run(lambda conn: conn.execute(sql, (user_id, entry_id)).fetchall())
        return _row_to_entry(rows[0]) if rows else None

    async def search(
        self,
        user_id: str,
        vector: Vector,
        *,
        limit: int,
        filter: SearchFilter | None = None,
        embedder: EmbedderInfo,
    ) -> list[SearchHit]:
        _check_query(user_id, vector, limit, embedder)
        flt = filter or SearchFilter()
        pairs = await self._run(
            lambda c: self._vector_hits(c, user_id, vector, limit, flt, embedder)
        )
        return [SearchHit(entry=_row_to_entry(row), score=score) for row, score in pairs]

    async def hybrid_search(
        self,
        user_id: str,
        query_text: str,
        vector: Vector,
        *,
        limit: int,
        filter: SearchFilter | None = None,
        embedder: EmbedderInfo,
    ) -> _Hybrids:
        _check_query(user_id, vector, limit, embedder)
        flt = filter or SearchFilter()
        return await self._run(
            lambda c: self._hybrid(c, user_id, query_text, vector, limit, flt, embedder)
        )

    async def list(self, user_id: str, filter: SearchFilter | None = None) -> _ListQuery:
        require_adapter_text(user_id, "user id")
        rows = await self._run(lambda conn: _select_rows(conn, user_id, filter, None))
        return [_row_to_entry(row) for row in rows]

    async def delete(self, user_id: str, ids: Sequence[str]) -> None:
        require_adapter_text(user_id, "user id")
        await self._run(lambda conn: self._delete(conn, user_id, list(ids)))

    async def delete_user(self, user_id: str) -> None:
        require_adapter_text(user_id, "user id")
        sql = "SELECT id FROM entries WHERE user_id = ?"
        await self._run(
            lambda conn: self._delete(
                conn, user_id, [r["id"] for r in conn.execute(sql, (user_id,)).fetchall()]
            )
        )

    async def count_stale(self, embedder: EmbedderInfo) -> int:
        sql = (
            "SELECT COUNT(*) FROM entries WHERE NOT (embedder_name = ? "
            "AND embedder_version = ? AND embedder_dimensions = ?)"
        )
        params = (embedder.name, embedder.version, embedder.dimensions)
        rows = await self._run(lambda conn: conn.execute(sql, params).fetchall())
        return int(rows[0][0])

    async def touch(self, user_id: str, ids: Sequence[str], at: datetime) -> None:
        require_adapter_text(user_id, "user id")
        if at.tzinfo is None:
            raise PermanentAdapterError("touch time must be timezone-aware")
        stamp = at.astimezone(UTC).isoformat()
        for start in range(0, len(ids), TOUCH_BATCH):
            batch = list(ids[start : start + TOUCH_BATCH])
            await self._run(partial(self._touch, user_id=user_id, ids=batch, stamp=stamp))

    async def optimize(self) -> None:
        """Merge FTS5 segments and refresh query-planner statistics."""

        def work(conn: sqlite3.Connection) -> None:
            conn.execute("INSERT INTO entries_fts(entries_fts) VALUES ('optimize')")
            conn.execute("PRAGMA optimize")

        await self._run(work)

    def _write_entries(
        self, conn: sqlite3.Connection, rows: Sequence[tuple[IndexEntry, tuple[Any, ...]]]
    ) -> None:
        for entry, params in rows:
            conn.execute(_UPSERT_SQL, params)
            rowid = conn.execute(
                "SELECT rowid FROM entries WHERE user_id = ? AND id = ?", (entry.user_id, entry.id)
            ).fetchone()[0]
            item = entry.item
            active = not (isinstance(item, Fact) and item.superseded_by is not None)
            self._vec.write(
                conn, rowid, entry.embedder.dimensions, entry.user_id, entry.kind, active, params[7]
            )

    @staticmethod
    def _touch(conn: sqlite3.Connection, *, user_id: str, ids: _Ids, stamp: str) -> None:
        marks = ",".join("?" * len(ids))
        conn.execute(
            "UPDATE entries SET item_json = json_set(item_json, '$.last_accessed', ?) "
            f"WHERE user_id = ? AND id IN ({marks}) "
            "AND julianday(json_extract(item_json, '$.last_accessed')) < julianday(?)",
            [stamp, user_id, *ids, stamp],
        )

    def _delete(self, conn: sqlite3.Connection, user_id: str, ids: _Ids) -> None:
        for entry_id in ids:
            row = conn.execute(
                "SELECT rowid FROM entries WHERE user_id = ? AND id = ?", (user_id, entry_id)
            ).fetchone()
            if row is not None:
                self._vec.remove(conn, [row[0]])
        _write_many(
            conn, "DELETE FROM entries WHERE user_id = ? AND id = ?", [(user_id, i) for i in ids]
        )

    def _vector_hits(
        self,
        conn: sqlite3.Connection,
        user_id: str,
        vector: Vector,
        limit: int,
        flt: SearchFilter,
        embedder: EmbedderInfo,
    ) -> _RowScores:
        """Best-first `(row, cosine)` pairs; `vec0` when it can answer exactly, else a scan."""
        usable = self._vec.available and flt.episode_status is None and any(vector)
        if usable:
            fast = self._knn_hits(conn, user_id, vector, limit, flt, embedder)
            if fast is not None:
                return fast
        return _scan_hits(conn, user_id, vector, limit, flt, embedder)

    def _knn_hits(
        self,
        conn: sqlite3.Connection,
        user_id: str,
        vector: Vector,
        limit: int,
        flt: SearchFilter,
        embedder: EmbedderInfo,
    ) -> _RowScores | None:
        """Answer from `vec0`, or None when only an exact scan can (see ADR 0027)."""
        k = limit + KNN_MARGIN
        pairs = self._vec.knn(conn, embedder.dimensions, json.dumps(list(vector)), user_id, flt, k)
        rows = self._fetch_by_rowid(conn, user_id, [rowid for rowid, _ in pairs])
        if len(rows) != len(pairs) or not all(_same_embedder(r, embedder) for r in rows.values()):
            return None
        ordered = sorted(((sim, rows[rid]["id"], rid) for rid, sim in pairs), key=_by_score_then_id)
        tie_at_cut = len(pairs) == k and ordered[limit - 1][0] == ordered[-1][0]
        if tie_at_cut and self._entry_count(conn, user_id) <= SCAN_EXACT_MAX:
            return None
        return [(rows[rid], sim) for sim, _, rid in ordered[:limit]]

    @staticmethod
    def _fetch_by_rowid(
        conn: sqlite3.Connection, user_id: str, rowids: Sequence[int]
    ) -> dict[int, sqlite3.Row]:
        """One statement for all rows; `+user_id` keeps the planner on the rowid lookup."""
        marks = ",".join("?" * len(rowids))
        cursor = conn.execute(
            f"SELECT rowid AS rid, * FROM entries WHERE rowid IN ({marks}) AND +user_id = ?",
            [*rowids, user_id],
        )
        return {row["rid"]: row for row in cursor}

    @staticmethod
    def _entry_count(conn: sqlite3.Connection, user_id: str) -> int:
        sql = "SELECT COUNT(*) FROM entries WHERE user_id = ?"
        return int(conn.execute(sql, (user_id,)).fetchone()[0])

    def _hybrid(
        self,
        conn: sqlite3.Connection,
        user_id: str,
        query_text: str,
        vector: Vector,
        limit: int,
        flt: SearchFilter,
        embedder: EmbedderInfo,
    ) -> _Hybrids:
        vector_pairs = self._vector_hits(conn, user_id, vector, HYBRID_CANDIDATES, flt, embedder)
        fts_rows, fts_strict = self._keyword_rows(conn, user_id, query_text, flt)
        similarity = {row["id"]: score for row, score in vector_pairs}
        rows = {row["id"]: row for row, _ in vector_pairs} | {row["id"]: row for row in fts_rows}
        fts_ids = [row["id"] for row in fts_rows]
        vector_ids = [row["id"] for row, _ in vector_pairs]
        snippets = {row["id"]: row["snip"] for row in fts_rows}
        fused = reciprocal_rank_fusion([fts_ids, vector_ids])[:limit]
        return [
            HybridHit(
                entry=_row_to_entry(rows[entry_id]),
                score=score,
                similarity=(
                    similarity[entry_id]
                    if entry_id in similarity
                    else self._fallback_similarity(rows[entry_id], vector, embedder)
                ),
                snippet=snippets.get(entry_id, ""),
                fts_rank=fts_ids.index(entry_id) + 1 if entry_id in snippets else None,
                vector_rank=vector_ids.index(entry_id) + 1 if entry_id in similarity else None,
                fts_strict=fts_strict and entry_id in snippets,
            )
            for entry_id, score in fused
        ]

    @staticmethod
    def _fallback_similarity(row: sqlite3.Row, vector: Vector, embedder: EmbedderInfo) -> float:
        if not _same_embedder(row, embedder):
            return 0.0
        return _cosine(vector, tuple(json.loads(row["vector_json"])))

    @staticmethod
    def _keyword_rows(
        conn: sqlite3.Connection, user_id: str, query_text: str, flt: SearchFilter
    ) -> tuple[_Rows, bool]:
        """Entries holding every word (BM25), or when none do, entries holding any word.

        The flag is True when the rows hold every word.
        """
        extra, params = _filter_sql(flt)
        for operator in ("AND", "OR"):
            match = clean_query(query_text, operator)
            if not match:
                return [], False
            try:
                rows = fts_search(conn, user_id, match, extra, params, HYBRID_CANDIDATES)
            except sqlite3.OperationalError as exc:
                if "fts5" not in str(exc).lower():
                    raise
                _log.warning("keyword search rejected the cleaned query: %s", type(exc).__name__)
                return [], False
            if rows:
                return rows, operator == "AND"
        return [], False

    async def _run[T](self, work: Callable[[sqlite3.Connection], T]) -> T:
        return await asyncio.to_thread(self._run_locked, work)

    def _run_locked[T](self, work: Callable[[sqlite3.Connection], T]) -> T:
        with self._lock:
            try:
                with self._conn:
                    return work(self._conn)
            except sqlite3.Error as exc:
                raise _translate(exc) from exc
