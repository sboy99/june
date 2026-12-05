"""`june ask`: one request in, the reply alone on stdout (ADR 0019)."""

import argparse
import contextlib
import os
from collections.abc import Sequence
from dataclasses import dataclass
from typing import Final, TextIO

from june.composition import App
from june.conversation import Session
from june.interfaces.cli.activity import activity_scope, terminal_activity
from june.interfaces.cli.errors import (
    command_parser,
    exit_code_for_stop,
    parse_args,
    render_stop,
)
from june.interfaces.cli.session import resolve_user_id, run_in_session, with_mcp_servers
from june.observability import ensure_trace
from june.runtime import ChatReply, ChatService, LoopStop

MAX_STDIN_BYTES: Final = 64 * 1024


@dataclass(frozen=True, slots=True)
class AskRequest:
    """A validated request; `user_id` is None when the operator gave no `--user`."""

    message: str
    user_id: str | None


def _parser() -> argparse.ArgumentParser:
    parser = command_parser("june ask", "Send one request, print the reply.")
    parser.add_argument("--user", help="user to ask as (default: JUNE_USER_ID)")
    parser.add_argument("message", nargs="?", help="the request; read from stdin when omitted")
    return parser


def _usage_error(parser: argparse.ArgumentParser, problem: str, stderr: TextIO) -> None:
    with contextlib.redirect_stderr(stderr):
        parser.error(problem)


def _read_stdin(stdin: TextIO) -> str | None:
    """The piped message, or None when stdin is a terminal or over the byte limit."""
    if stdin.isatty():
        return None
    buffer = getattr(stdin, "buffer", None)
    if buffer is not None:
        raw = buffer.read(MAX_STDIN_BYTES + 1)
        return raw.decode(errors="replace").strip() if len(raw) <= MAX_STDIN_BYTES else None
    text = stdin.read(MAX_STDIN_BYTES + 1)
    return text.strip() if len(text.encode()) <= MAX_STDIN_BYTES else None


def _no_message_problem(stdin: TextIO) -> str:
    if stdin.isatty():
        return "no message: pass one as an argument or pipe it on stdin"
    return f"no message: pass one as an argument or pipe at most {MAX_STDIN_BYTES} bytes"


def parse_ask(argv: Sequence[str], stdin: TextIO, stdout: TextIO, stderr: TextIO) -> AskRequest:
    """Validate the whole `ask` command line before any app work; exits via `SystemExit`."""
    parser = _parser()
    args = parse_args(parser, argv, stdout, stderr)
    if args.message is not None:
        message = args.message
    else:
        piped = _read_stdin(stdin)
        if piped is None:
            _usage_error(parser, _no_message_problem(stdin), stderr)
        message = piped
    if not message.strip():
        _usage_error(parser, "the message is blank", stderr)
    return AskRequest(message=message, user_id=args.user)


async def run_ask(app: App, request: AskRequest, stdout: TextIO, stderr: TextIO) -> int:
    """Run one turn with the MCP servers up, end the Session, and return the exit code."""
    user_id = resolve_user_id(app, request.user_id)

    async def body(chat: ChatService) -> int:
        return await _ask(chat, user_id, request.message, stdout, stderr)

    return await with_mcp_servers(app, body)


async def _ask(
    chat: ChatService, user_id: str, message: str, stdout: TextIO, stderr: TextIO
) -> int:
    async def turn(session: Session) -> tuple[ChatReply, Session]:
        with ensure_trace(), activity_scope(terminal_activity(stderr, os.environ)):
            reply = await chat.chat(session, message)
        return reply, reply.session

    reply = await run_in_session(chat, user_id, turn)
    if reply.stop is LoopStop.ANSWERED:
        print(reply.reply, file=stdout)
    else:
        print(render_stop(reply.stop, reply.error_code), file=stderr)
    return exit_code_for_stop(reply.stop)
