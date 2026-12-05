"""Identify the persona under test: its `Version:` number and sha256."""

import hashlib
import re
from dataclasses import dataclass
from pathlib import Path

from evals.errors import EvalSetupError

_VERSION_LINE = re.compile(r"^Version:\s*(\d+)\s*$", re.MULTILINE)


@dataclass(frozen=True, slots=True)
class SoulInfo:
    """`version` is None when the file has no `Version:` line."""

    version: int | None
    sha256: str


def parse_version(text: str) -> int | None:
    match = _VERSION_LINE.search(text)
    return int(match.group(1)) if match else None


def read_soul(path: Path) -> SoulInfo:
    try:
        data = path.read_bytes()
    except OSError as exc:
        raise EvalSetupError(f"cannot read persona {path}: {exc}") from exc
    return SoulInfo(
        version=parse_version(data.decode("utf-8", errors="replace")),
        sha256=hashlib.sha256(data).hexdigest(),
    )
