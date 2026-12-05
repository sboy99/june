import asyncio
import io

import pytest

from june.interfaces.cli.activity import (
    CLEAR_LINE,
    TerminalReporter,
    format_duration,
    terminal_activity,
)
from june.observability import ModelThinking, ToolFinished, ToolStarted

pytestmark = pytest.mark.unit


class Tty(io.StringIO):
    def isatty(self) -> bool:
        return True


async def never_sleep(_seconds: float) -> None:
    await asyncio.Event().wait()


def test_ok_note_shows_tool_preview_and_duration_without_color():
    stream = Tty()
    reporter = TerminalReporter(stream, color=False)

    reporter.report(ToolStarted("read_file", "path=README.md"))
    reporter.report(ToolFinished("read_file", "ok", 0.012))

    assert stream.getvalue().endswith("● read_file  path=README.md  ✓ 12 ms\n")
    assert "\x1b[" not in stream.getvalue().replace(CLEAR_LINE, "")


def test_failed_note_shows_the_error_code():
    stream = Tty()
    reporter = TerminalReporter(stream, color=False)

    reporter.report(ToolStarted("web_fetch", "url=https://example.com"))
    reporter.report(ToolFinished("web_fetch", "error", 0.5, "safety_denied"))

    assert "✗ safety_denied" in stream.getvalue()


def test_colored_note_uses_ansi_codes():
    stream = Tty()
    reporter = TerminalReporter(stream, color=True)

    reporter.report(ToolStarted("t", ""))
    reporter.report(ToolFinished("t", "ok", 0.001))

    assert "\x1b[32m" in stream.getvalue()


def test_duration_switches_to_seconds_above_one_second():
    assert format_duration(1.25) == "1.2 s"


async def test_spinner_draws_while_thinking_and_clears_when_done():
    stream = Tty()
    reporter = TerminalReporter(stream, color=False, sleep=never_sleep)

    reporter.report(ModelThinking(active=True))
    await asyncio.sleep(0)
    reporter.report(ModelThinking(active=False))

    assert "thinking…" in stream.getvalue()
    assert stream.getvalue().endswith(CLEAR_LINE)


async def test_stop_clears_a_running_spinner():
    stream = Tty()
    reporter = TerminalReporter(stream, color=False, sleep=never_sleep)
    reporter.report(ModelThinking(active=True))
    await asyncio.sleep(0)

    reporter.stop()

    assert stream.getvalue().endswith(CLEAR_LINE)


def test_terminal_activity_is_none_when_stderr_is_not_a_terminal():
    assert terminal_activity(io.StringIO(), {}) is None


def test_terminal_activity_exists_for_a_terminal():
    assert terminal_activity(Tty(), {}) is not None


def test_no_color_disables_colour():
    stream = Tty()
    reporter = terminal_activity(stream, {"NO_COLOR": "1"})
    assert reporter is not None

    reporter.report(ToolStarted("t", ""))
    reporter.report(ToolFinished("t", "ok", 0.001))

    assert "\x1b[3" not in stream.getvalue()


def test_dumb_terminal_disables_colour():
    stream = Tty()
    reporter = terminal_activity(stream, {"TERM": "dumb"})
    assert reporter is not None

    reporter.report(ToolStarted("t", ""))
    reporter.report(ToolFinished("t", "ok", 0.001))

    assert "\x1b[3" not in stream.getvalue()


def test_control_characters_never_reach_the_terminal():
    stream = Tty()
    reporter = TerminalReporter(stream, color=False)

    reporter.report(ToolStarted("evil\x1b[2J\x07", "path=a\x1b]0;x\x07b\x9bc"))
    reporter.report(ToolFinished("evil\x1b[2J\x07", "error", 0.1, "bad\x1bcode\n"))

    assert stream.getvalue() == "● evil[2J  path=a]0;xbc  ✗ badcode\n"


async def test_notes_without_spinner_never_draw_the_spinner():
    stream = Tty()
    reporter = TerminalReporter(stream, color=False, sleep=never_sleep, spinner=False)

    reporter.report(ModelThinking(active=True))
    await asyncio.sleep(0)
    reporter.report(ModelThinking(active=False))
    reporter.report(ToolStarted("t", ""))
    reporter.report(ToolFinished("t", "ok", 0.001))

    assert "thinking" not in stream.getvalue()
    assert "● t" in stream.getvalue()


def test_terminal_activity_can_disable_the_spinner_but_keeps_notes():
    stream = Tty()
    reporter = terminal_activity(stream, {}, spinner=False)
    assert reporter is not None

    reporter.report(ToolStarted("t", ""))
    reporter.report(ToolFinished("t", "ok", 0.001))

    assert "● t" in stream.getvalue()
