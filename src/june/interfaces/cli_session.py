"""Run-time pieces `ask` and `chat` share: MCP server lifetime and ending a Session (ADR 0019)."""

import asyncio
from collections.abc import Awaitable, Callable
from typing import Final

from june.composition import App, start_mcp_servers, stop_mcp_servers
from june.conversation import Session
from june.observability import get_logger
from june.runtime import ChatService

SESSION_DRAIN_TIMEOUT_SECONDS: Final = 30.0

_log = get_logger(__name__)


async def with_mcp_servers(app: App, body: Callable[[ChatService], Awaitable[int]]) -> int:
    """Run `body` on the Chat service with the MCP servers up; they stop on every exit path."""
    started = await start_mcp_servers(app)
    try:
        return await body(started.chat_service)
    finally:
        await stop_mcp_servers(started)


async def end_session_bounded(chat: ChatService, session: Session) -> None:
    """End the Session and wait for the Session closer; a timeout is logged, never fatal."""
    chat.end_session(session)
    try:
        await asyncio.wait_for(chat.drain(), SESSION_DRAIN_TIMEOUT_SECONDS)
    except TimeoutError:
        _log.warning("session close did not finish within %.0f s", SESSION_DRAIN_TIMEOUT_SECONDS)
    except asyncio.CancelledError:
        _log.warning("session close abandoned: interrupted while waiting for the closer")


def resolve_user_id(app: App, requested: str | None) -> str:
    """The `--user` the operator gave, else the configured default user."""
    return requested or app.settings.user_id


async def run_in_session[T](
    chat: ChatService, user_id: str, body: Callable[[Session], Awaitable[tuple[T, Session]]]
) -> T:
    """Start a Session, run `body`, and end whichever Session it reached on every exit path.

    `body` returns its result with the Session to end (a turn may have replaced it).
    """
    session = await chat.start_session(user_id)
    ended = session
    try:
        result, ended = await body(session)
    finally:
        await end_session_bounded(chat, ended)
    return result
