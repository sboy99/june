"""FTS5 side of the SQLite index: schema, query cleaning and keyword search."""

import re
import sqlite3
from typing import Any

from june.memory.domain import Episode, Fact

FTS_TOKENIZER = "porter unicode61 remove_diacritics 2"
MAX_QUERY_WORDS = 32
_WORD = re.compile(r"\w", re.UNICODE)
# Filler words add no signal to a keyword match and would drown a rare name or id.
STOPWORDS = frozenset(
    {
        *("a", "an", "the", "of", "to", "in", "on", "at", "by", "for", "with", "from"),
        *("and", "or", "is", "are", "was", "were", "be", "been", "do", "does", "did"),
        *("what", "which", "who", "whom", "whose", "when", "where", "how", "this", "that"),
        *("these", "those", "it", "its", "i", "me", "my", "we", "our", "you", "your"),
        *("about", "any"),
    }
)

ENTRIES_FTS_STATEMENTS = (
    f"""CREATE VIRTUAL TABLE IF NOT EXISTS entries_fts USING fts5(
    content, tags, content='entries', content_rowid='rowid',
    tokenize='{FTS_TOKENIZER}')""",
    """CREATE TRIGGER IF NOT EXISTS entries_fts_insert AFTER INSERT ON entries BEGIN
    INSERT INTO entries_fts(rowid, content, tags) VALUES (new.rowid, new.content, new.tags);
END""",
    """CREATE TRIGGER IF NOT EXISTS entries_fts_delete AFTER DELETE ON entries BEGIN
    INSERT INTO entries_fts(entries_fts, rowid, content, tags)
    VALUES ('delete', old.rowid, old.content, old.tags);
END""",
    """CREATE TRIGGER IF NOT EXISTS entries_fts_update AFTER UPDATE OF content, tags
    ON entries BEGIN
    INSERT INTO entries_fts(entries_fts, rowid, content, tags)
    VALUES ('delete', old.rowid, old.content, old.tags);
    INSERT INTO entries_fts(rowid, content, tags) VALUES (new.rowid, new.content, new.tags);
END""",
)

# The inner query ranks and limits first so `snippet` runs for the kept rows only,
# not for every row the match touches (which dominated latency for broad OR queries).
_SEARCH_SQL = """
SELECT e.*, snippet(entries_fts, -1, '[', ']', '...', 16) AS snip
FROM (
    SELECT entries_fts.rowid AS rid
    FROM entries_fts JOIN entries ON entries.rowid = entries_fts.rowid
    WHERE entries_fts MATCH ? AND entries.user_id = ?{extra}
    ORDER BY bm25(entries_fts), entries.id
    LIMIT ?
) AS hit
JOIN entries_fts ON entries_fts.rowid = hit.rid
JOIN entries e ON e.rowid = hit.rid
WHERE entries_fts MATCH ?
ORDER BY bm25(entries_fts), e.id
"""


def content_and_tags(item: Fact | Episode) -> tuple[str, str]:
    """The text FTS indexes: the Fact text or Episode summary, and its labels."""
    if isinstance(item, Fact):
        tags = [item.type.value, *([item.profile_key] if item.profile_key else [])]
        return item.text, " ".join(tags)
    return item.summary, item.type.value


def clean_query(text: str, operator: str = "OR") -> str:
    """Quote every word so no FTS5 operator or syntax in `text` can change the query.

    Words are joined with `operator` (`OR` or `AND`). A word with no letter or digit,
    and a filler word (`STOPWORDS`), is dropped; at most `MAX_QUERY_WORDS` are kept.
    A blank result means there is nothing to search for.
    """
    words = [w.replace('"', "").replace("\x00", "") for w in text.split()]
    kept = [w for w in words if _WORD.search(w) and w.casefold() not in STOPWORDS]
    kept = kept[:MAX_QUERY_WORDS]
    return f" {operator} ".join(f'"{w}"' for w in kept)


def fts_search(
    conn: sqlite3.Connection,
    user_id: str,
    match: str,
    extra_sql: str,
    params: list[Any],
    limit: int,
) -> list[sqlite3.Row]:
    """Best-first keyword hits (BM25) for one user; `match` must come from `clean_query`."""
    sql = _SEARCH_SQL.format(extra=extra_sql)
    return conn.execute(sql, [match, user_id, *params, limit, match]).fetchall()
