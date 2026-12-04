"""`june ask`: one request in, the reply alone on stdout (ADR 0019)."""

import argparse
import asyncio
import contextlib
from collections.abc import Sequence
from dataclasses import dataclass
from typing import Final, TextIO

from june.composition import App, start_mcp_servers, stop_mcp_servers
from june.interfaces.cli_errors import exit_code_for_stop, parse_args, render_stop
from june.observability import get_logger
from june.runtime import ChatService
from june.runtime.loop import LoopStop

MAX_STDIN_BYTES: Final = 64 * 1024
SESSION_DRAIN_TIMEOUT_SECONDS: Final = 30.0

_log = get_logger(__name__)


@dataclass(frozen=True, slots=True)
class AskRequest:
    """A validated request; `user_id` is None when the operator gave no `--user`."""

    message: str
    user_id: str | None


def _parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="june ask", description="Send one request, print the reply."
    )
    parser.add_argument("--user", help="user to ask as (default: JUNE_USER_ID)")
    parser.add_argument("message", nargs="?", help="the request; read from stdin when omitted")
    return parser


def _usage_error(parser: argparse.ArgumentParser, problem: str, stderr: TextIO) -> None:
    with contextlib.redirect_stderr(stderr):
        parser.error(problem)


def _read_stdin(stdin: TextIO) -> str | None:
    """The piped message, or None when stdin is a terminal or over the limit."""
    if stdin.isatty():
        return None
    text = stdin.read(MAX_STDIN_BYTES + 1)
    return text.strip() if len(text.encode()) <= MAX_STDIN_BYTES else None


def parse_ask(argv: Sequence[str], stdin: TextIO, stdout: TextIO, stderr: TextIO) -> AskRequest:
    """Validate the whole `ask` command line before any app work; exits via `SystemExit`."""
    parser = _parser()
    args = parse_args(parser, argv, stdout, stderr)
    if args.message is not None:
        message = args.message
    else:
        piped = _read_stdin(stdin)
        if piped is None:
            _usage_error(
                parser, f"no message: pass one or pipe at most {MAX_STDIN_BYTES} bytes", stderr
            )
        message = piped
    if not message.strip():
        _usage_error(parser, "the message is blank", stderr)
    return AskRequest(message=message, user_id=args.user)


async def run_ask(app: App, request: AskRequest, stdout: TextIO, stderr: TextIO) -> int:
    """Run one turn with the MCP servers up, end the Session, and return the exit code."""
    started = await start_mcp_servers(app)
    try:
        return await _ask(
            started.chat_service,
            request.user_id or app.settings.user_id,
            request.message,
            stdout,
            stderr,
        )
    finally:
        await stop_mcp_servers(started)


async def _ask(
    chat: ChatService, user_id: str, message: str, stdout: TextIO, stderr: TextIO
) -> int:
    session = await chat.start_session(user_id)
    reply = await chat.chat(session, message)
    chat.end_session(reply.session)
    await _drain_bounded(chat)
    if reply.stop is LoopStop.ANSWERED:
        print(reply.reply, file=stdout)
    else:
        print(render_stop(reply.stop, reply.error_code), file=stderr)
    return exit_code_for_stop(reply.stop)


async def _drain_bounded(chat: ChatService) -> None:
    """Wait for the Session closer; a timeout is logged and never changes the exit code."""
    try:
        await asyncio.wait_for(chat.drain(), SESSION_DRAIN_TIMEOUT_SECONDS)
    except TimeoutError:
        _log.warning("session close did not finish within %.0f s", SESSION_DRAIN_TIMEOUT_SECONDS)
