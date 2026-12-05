"""Atomic file writes: temp file in the same directory, then rename over the target."""

import os
import stat
import tempfile
from pathlib import Path

from june.shared.errors import ToolError

_DEFAULT_FILE_MODE = 0o666


def _missing_directories(directory: Path) -> list[Path]:
    """Ancestors of `directory` (itself included) that do not exist yet, outermost first."""
    missing: list[Path] = []
    for candidate in (directory, *directory.parents):
        if candidate.exists():
            break
        missing.append(candidate)
    return missing[::-1]


def _target_mode(target: Path) -> int:
    """Existing file's permission bits, or the umask-respecting default for a new file."""
    try:
        return stat.S_IMODE(target.stat().st_mode)
    except FileNotFoundError:
        umask = os.umask(0)
        os.umask(umask)
        return _DEFAULT_FILE_MODE & ~umask


def write_atomically(target: Path, data: bytes) -> None:
    """Write via a temp file in the same directory, then rename over the target.

    Parent directories this call created are removed again if the write fails.
    """
    temp_path: str | None = None
    created: list[Path] = []
    try:
        created = _missing_directories(target.parent)
        target.parent.mkdir(parents=True, exist_ok=True)
        mode = _target_mode(target)
        descriptor, temp_path = tempfile.mkstemp(dir=target.parent, prefix=".june-write-")
        with os.fdopen(descriptor, "wb") as handle:
            os.fchmod(handle.fileno(), mode)
            handle.write(data)
        os.replace(temp_path, target)
        temp_path = None
    except OSError as exc:
        if temp_path is not None:
            Path(temp_path).unlink(missing_ok=True)
            temp_path = None
        for directory in reversed(created):
            try:
                directory.rmdir()
            except OSError:
                break
        raise ToolError("write_file: could not write the file") from exc
    finally:
        if temp_path is not None:
            Path(temp_path).unlink(missing_ok=True)
