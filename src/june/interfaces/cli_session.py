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
