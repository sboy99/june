"""Helpers shared by the SQLite adapters of the scheduling module."""

import sqlite3
from datetime import datetime

from june.shared import AdapterError, PermanentAdapterError, TransientAdapterError

_BUSY_MARKERS = ("locked", "busy")


def translate(exc: sqlite3.Error) -> AdapterError:
    text = f"sqlite job store failed: {type(exc).__name__}"
    if isinstance(exc, sqlite3.OperationalError) and any(
        marker in str(exc).lower() for marker in _BUSY_MARKERS
    ):
        return TransientAdapterError(text, cause=exc)
    return PermanentAdapterError(text, cause=exc)


def stamp(value: datetime) -> str:
    """Fixed-width UTC text, so string order equals time order."""
    return value.isoformat(timespec="microseconds")
