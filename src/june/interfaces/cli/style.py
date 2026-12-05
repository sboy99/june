"""Plain ANSI styling for the terminal; no dependency, `NO_COLOR` honored."""

import re
from collections.abc import Mapping
from typing import Final, TextIO

RESET: Final = "\x1b[0m"
BOLD: Final = "1"
DIM: Final = "2"
RED: Final = "31"
GREEN: Final = "32"
CYAN: Final = "36"

_CONTROL_CHARS = re.compile(r"[\x00-\x1f\x7f-\x9f]")


def strip_controls(text: str) -> str:
    """`text` without C0/C1 control characters (ESC, BEL, newlines...), safe to print raw."""
    return _CONTROL_CHARS.sub("", text)


def color_enabled(stream: TextIO, environ: Mapping[str, str]) -> bool:
    """Colour only on a terminal, never with `NO_COLOR` set or `TERM=dumb`."""
    if environ.get("NO_COLOR") or environ.get("TERM") == "dumb":
        return False
    return stream.isatty()


def paint(text: str, code: str, enabled: bool) -> str:
    """`text` wrapped in the SGR `code` when `enabled`, else unchanged."""
    return f"\x1b[{code}m{text}{RESET}" if enabled else text
