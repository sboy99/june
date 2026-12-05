"""CLI error contract (ADR 0019): the one-line error format and the exit-code table."""

import argparse
import contextlib
from collections.abc import Sequence
from typing import Final, TextIO

from june.runtime.domain import LoopStop
from june.shared import AgentError

MAX_MESSAGE_CHARS: Final = 500
EXIT_RUNTIME_FAILURE: Final = 1
EXIT_USAGE: Final = 2
EXIT_CONFIG: Final = 3
EXIT_SAFETY_DENIED: Final = 4
EXIT_BUDGET: Final = 5
EXIT_INTERNAL_ERROR: Final = 70
EXIT_INTERRUPTED: Final = 130
EXIT_TERMINATED: Final = 143

# Keyed by `AgentError.code`. Rows are added, never renumbered. A subclass without
# its own row inherits its nearest ancestor's row.
EXIT_CODES: Final[dict[str, int]] = {
    AgentError.code: EXIT_RUNTIME_FAILURE,
    "config_error": EXIT_CONFIG,
    "persona_not_found": EXIT_CONFIG,
    "safety_denied": EXIT_SAFETY_DENIED,
    "budget_exceeded": EXIT_BUDGET,
}


def exit_code_for(error: AgentError) -> int:
    """Exit code for an expected failure: the first row found walking up the class chain."""
    for cls in type(error).__mro__:
        code = getattr(cls, "code", None)
        if code in EXIT_CODES:
            return EXIT_CODES[code]
    return EXIT_RUNTIME_FAILURE


_STOP_EXIT_CODES: Final[dict[LoopStop, int]] = {
    LoopStop.ANSWERED: 0,
    LoopStop.SAFETY_DENIED: EXIT_SAFETY_DENIED,
    LoopStop.MAX_STEPS: EXIT_BUDGET,
    LoopStop.TOKEN_BUDGET: EXIT_BUDGET,
    LoopStop.TIME_BUDGET: EXIT_BUDGET,
    LoopStop.LOOP_DETECTED: EXIT_BUDGET,
}


def exit_code_for_stop(stop: LoopStop) -> int:
    """Exit code for a turn's Loop stop: 0 only for `answered`, 1 for any unlisted stop."""
    return _STOP_EXIT_CODES.get(stop, EXIT_RUNTIME_FAILURE)


def render_stop(stop: LoopStop, error_code: str | None) -> str:
    """The single stderr line for a turn that ended without an answer."""
    suffix = f" [{error_code}]" if error_code else ""
    return f"june: error: turn stopped: {stop.value}{suffix}"


def render_error(error: AgentError) -> str:
    """The single stderr line for an expected failure."""
    message = " ".join(str(error).split())[:MAX_MESSAGE_CHARS]
    suffix = " (retryable)" if error.retryable else ""
    return f"june: error: {message} [{error.code}]{suffix}"


def render_internal_error(error: BaseException) -> str:
    """The single stderr line for an unexpected exception: its type, never its message."""
    return f"june: internal error: {type(error).__name__}"


EXIT_CODES_HELP: Final = """exit codes:
  0  success
  1  runtime failure
  2  usage error
  3  configuration or persona error
  4  safety denied
  5  budget exceeded
  70  internal error
  130  interrupted (Ctrl-C)
  143  terminated (SIGTERM)
"""


def command_parser(prog: str, description: str) -> argparse.ArgumentParser:
    """A parser whose `--help` ends with the exit-code table."""
    return argparse.ArgumentParser(
        prog=prog,
        description=description,
        epilog=EXIT_CODES_HELP,
        formatter_class=argparse.RawDescriptionHelpFormatter,
    )


def parse_args(
    parser: argparse.ArgumentParser, argv: Sequence[str], stdout: TextIO, stderr: TextIO
) -> argparse.Namespace:
    """`parser.parse_args` with its usage, help and error text written to the given streams.

    Like argparse, exits via `SystemExit` for `--help`, `--version` and bad arguments.
    """
    with contextlib.redirect_stdout(stdout), contextlib.redirect_stderr(stderr):
        return parser.parse_args(argv)
