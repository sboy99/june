"""`june chat`: many turns on one Session, replies on stdout, errors on stderr (ADR 0019)."""

import asyncio
import signal
from collections.abc import Iterator, Sequence
from contextlib import contextmanager
from dataclasses import dataclass
from types import FrameType
from typing import Final, TextIO

from june.composition import App
from june.conversation import Session
from june.interfaces.cli_errors import command_parser, parse_args, render_error, render_stop
from june.interfaces.cli_session import end_session_bounded, with_mcp_servers
from june.interfaces.cli_signals import Terminated
from june.runtime import ChatService
from june.runtime.loop import LoopStop
from june.shared import AgentError

PROMPT: Final = "you> "
HINT: Final = "Type /exit to leave."
EXIT_COMMANDS: Final = frozenset({"/exit", "/quit"})


@dataclass(frozen=True, slots=True)
class ChatRequest:
    """A validated chat command; `user_id` is None when the operator gave no `--user`."""

    user_id: str | None


def parse_chat(argv: Sequence[str], stdout: TextIO, stderr: TextIO) -> ChatRequest:
    """Validate the `chat` command line before any app work; exits via `SystemExit`."""
    parser = command_parser("june chat", "Talk to the agent.")
    parser.add_argument("--user", help="user to chat as (default: JUNE_USER_ID)")
    return ChatRequest(user_id=parse_args(parser, argv, stdout, stderr).user)


class _TurnInterrupt:
    """SIGINT handler: cancels the running turn; outside a turn it raises `KeyboardInterrupt`.

    `terminate` is the SIGTERM handler: it cancels the running turn and marks the chat as
    terminated, or outside a turn (a blocking read) raises `Terminated`.
    """

    def __init__(self) -> None:
        self.turn: asyncio.Task[object] | None = None
        self.terminated = False

    def __call__(self, _signum: int, _frame: FrameType | None) -> None:
        if self.turn is None or self.turn.done():
            raise KeyboardInterrupt
        self.turn.cancel()

    def terminate(self, _signum: int, _frame: FrameType | None) -> None:
        if self.turn is None or self.turn.done():
            raise Terminated
        self.terminated = True
        self.turn.cancel()


@contextmanager
def _interrupts_cancel_turns(interrupt: _TurnInterrupt) -> Iterator[None]:
    previous_int = signal.signal(signal.SIGINT, interrupt)
    previous_term = signal.signal(signal.SIGTERM, interrupt.terminate)
    try:
        yield
    finally:
        signal.signal(signal.SIGINT, previous_int)
        signal.signal(signal.SIGTERM, previous_term)


async def run_chat(
    app: App, request: ChatRequest, stdin: TextIO, stdout: TextIO, stderr: TextIO
) -> int:
    """Converse until `/exit`, end of input or Ctrl-C at the prompt; always returns 0."""
    user_id = request.user_id or app.settings.user_id

    async def body(chat: ChatService) -> int:
        session = await chat.start_session(user_id)
        try:
            session = await _converse(chat, session, stdin, stdout, stderr)
        finally:
            await end_session_bounded(chat, session)
        return 0

    return await with_mcp_servers(app, body)


async def _converse(
    chat: ChatService, session: Session, stdin: TextIO, stdout: TextIO, stderr: TextIO
) -> Session:
    interactive = stdin.isatty()
    if interactive:
        print(HINT, file=stdout)
    interrupt = _TurnInterrupt()
    with _interrupts_cancel_turns(interrupt):
        while True:
            line = _read_line(stdin, stdout, interactive)
            if line is None or line in EXIT_COMMANDS:
                return session
            if line:
                session = await _turn(chat, session, line, interrupt, stdout, stderr)


def _read_line(stdin: TextIO, stdout: TextIO, interactive: bool) -> str | None:
    """The next stripped line; None at end of input or Ctrl-C at the prompt."""
    if interactive:
        print(PROMPT, end="", file=stdout, flush=True)
    try:
        line = stdin.readline()
    except KeyboardInterrupt:
        if interactive:
            print(file=stdout)
        return None
    return line.strip() if line else None


async def _turn(
    chat: ChatService,
    session: Session,
    message: str,
    interrupt: _TurnInterrupt,
    stdout: TextIO,
    stderr: TextIO,
) -> Session:
    """One turn; returns the Session to continue with (unchanged when the turn failed)."""
    interrupt.turn = asyncio.ensure_future(chat.chat(session, message))
    try:
        reply = await interrupt.turn
    except asyncio.CancelledError:
        if interrupt.terminated:
            raise Terminated from None
        if _outer_cancel_requested():
            raise
        print(file=stderr)
        return session
    except AgentError as exc:
        print(render_error(exc), file=stderr)
        return session
    finally:
        interrupt.turn = None
    if reply.stop is LoopStop.ANSWERED:
        print(reply.reply, file=stdout)
    else:
        print(render_stop(reply.stop, reply.error_code), file=stderr)
    return reply.session


def _outer_cancel_requested() -> bool:
    task = asyncio.current_task()
    return task is not None and task.cancelling() > 0
