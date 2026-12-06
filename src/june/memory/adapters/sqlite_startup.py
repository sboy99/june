"""Startup checks and settings for the SQLite index connection."""

import sqlite3

from june.observability import get_logger
from june.shared import PermanentAdapterError

BUSY_TIMEOUT_MS = 5000
# Upper bound (KiB, 256 MiB), not an allocation: pages are cached as they are read. A vector scan
# touches the whole index and, at SQLite's 2 MiB default, evicts keyword-search pages each call.
CACHE_SIZE_KIB = 256 * 1024
_WAL_MODES = ("wal", "memory")
_log = get_logger(__name__)


def configure_connection(conn: sqlite3.Connection) -> None:
    """Require FTS5, wait on locks, and use WAL; warn (not fail) when WAL is refused."""
    require_fts5(conn)
    conn.execute(f"PRAGMA busy_timeout = {BUSY_TIMEOUT_MS}")
    conn.execute(f"PRAGMA cache_size = -{CACHE_SIZE_KIB}")
    if int(conn.execute("PRAGMA busy_timeout").fetchone()[0]) != BUSY_TIMEOUT_MS:
        _log.warning("sqlite busy_timeout was not applied")
    mode = str(conn.execute("PRAGMA journal_mode = WAL").fetchone()[0]).lower()
    if mode not in _WAL_MODES:
        _log.warning("sqlite WAL mode unavailable, journal mode is %s", mode)


def require_fts5(conn: sqlite3.Connection) -> None:
    """Raise `PermanentAdapterError` when this SQLite build lacks FTS5."""
    options = {str(row[0]) for row in conn.execute("PRAGMA compile_options")}
    if "ENABLE_FTS5" not in options:
        raise PermanentAdapterError("sqlite was built without FTS5, which memory search needs")
