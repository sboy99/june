"""Terminal renderer for the activity reporter: tool-call notes and a spinner on stderr.

Shown only when stderr is a terminal, so piped and redirected output is unchanged (ADR 0024).
"""

import asyncio
import logging
from collections.abc import Awaitable, Callable, Generator, Mapping
from contextlib import contextmanager
from typing import Final, TextIO

from june.interfaces.cli.style import CYAN, DIM, GREEN, RED, color_enabled, paint, strip_controls
from june.observability import (
    ActivityEvent,
    ModelThinking,
    ToolFinished,
    ToolStarted,
    activity_context,
)
from june.observability.logging import ROOT_LOGGER_NAME

SPINNER_FRAMES: Final = "⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏"
SPINNER_INTERVAL_SECONDS: Final = 0.08
CLEAR_LINE: Final = "\r\x1b[2K"
BULLET: Final = "●"
OK_MARK: Final = "✓"
FAIL_MARK: Final = "✗"
MILLIS_PER_SECOND: Final = 1000
FALLBACK_ERROR: Final = "error"

Sleep = Callable[[float], Awaitable[None]]


def format_duration(seconds: float) -> str:
    """`12 ms` under a second, `1.2 s` above."""
    if seconds < 1:
        return f"{round(seconds * MILLIS_PER_SECOND)} ms"
    return f"{seconds:.1f} s"


class TerminalReporter:
    """Renders activity events to `stream`; owns the spinner task while the model thinks."""

    def __init__(
        self, stream: TextIO, color: bool, sleep: Sleep = asyncio.sleep, spinner: bool = True
    ) -> None:
        self._stream = stream
        self._color = color
        self._sleep = sleep
        self._spinner_enabled = spinner
        self._spinner: asyncio.Task[None] | None = None
        self._previews: list[str] = []

    def report(self, event: ActivityEvent) -> None:
        if isinstance(event, ModelThinking):
            self._stop_spinner()
            if event.active and self._spinner_enabled:
                self._spinner = asyncio.get_running_loop().create_task(self._spin())
        elif isinstance(event, ToolStarted):
            self._stop_spinner()
            self._previews.append(strip_controls(event.preview))
        else:
            self._stop_spinner()
            self._write(self._note(event, self._previews.pop() if self._previews else ""))

    def stop(self) -> None:
        """Stop the spinner and leave the cursor on a clean line (call when a turn ends)."""
        self._stop_spinner()
        self._previews.clear()

    def _note(self, event: ToolFinished, preview: str) -> str:
        if event.outcome == "ok":
            verdict = paint(f"{OK_MARK} {format_duration(event.seconds)}", GREEN, self._color)
        else:
            code = strip_controls(event.error_code or FALLBACK_ERROR)
            verdict = paint(f"{FAIL_MARK} {code}", RED, self._color)
        name = paint(f"{BULLET} {strip_controls(event.tool)}", CYAN, self._color)
        shown = paint(preview, DIM, self._color) if preview else ""
        return "  ".join(part for part in (name, shown, verdict) if part) + "\n"

    async def _spin(self) -> None:
        frame = 0
        while True:
            char = SPINNER_FRAMES[frame % len(SPINNER_FRAMES)]
            label = paint(f"{char} thinking…", DIM, self._color)
            self._write(f"{CLEAR_LINE}{label}")
            frame += 1
            await self._sleep(SPINNER_INTERVAL_SECONDS)

    def _stop_spinner(self) -> None:
        if self._spinner is None:
            return
        self._spinner.cancel()
        self._spinner = None
        self._write(CLEAR_LINE)

    def _write(self, text: str) -> None:
        self._stream.write(text)
        self._stream.flush()


def terminal_activity(
    stderr: TextIO,
    environ: Mapping[str, str],
    sleep: Sleep = asyncio.sleep,
    spinner: bool = True,
) -> TerminalReporter | None:
    """A reporter for `stderr`, or None when it is not a terminal.

    `spinner=False` keeps the notes but never draws the spinner.
    """
    if not stderr.isatty():
        return None
    return TerminalReporter(stderr, color_enabled(stderr, environ), sleep, spinner)


def info_logs_enabled() -> bool:
    """Whether INFO log lines would be written (to the same terminal stderr as the spinner)."""
    return logging.getLogger(ROOT_LOGGER_NAME).isEnabledFor(logging.INFO)


@contextmanager
def activity_scope(stderr: TextIO, environ: Mapping[str, str]) -> Generator[None, None, None]:
    """Bind a terminal reporter for a turn (nothing off a terminal); leave a clean line after.

    The spinner is skipped while INFO logs share the terminal, since JSON lines would collide.
    """
    reporter = terminal_activity(stderr, environ, spinner=not info_logs_enabled())
    if reporter is None:
        yield
        return
    try:
        with activity_context(reporter):
            yield
    finally:
        reporter.stop()
