"""Command-line entry point: boots the app, reports readiness and exits."""

import asyncio
import sys
from importlib.metadata import version

from june.composition import App, build_app, start_mcp_servers, stop_mcp_servers
from june.config import load_settings
from june.observability import configure_logging
from june.shared import AgentError


def main() -> int:
    """Boot the application and print a readiness line."""
    try:
        settings = load_settings()
        configure_logging(settings.log_level)
        app = build_app(settings)
        asyncio.run(_run(app))
    except AgentError as exc:
        print(f"june: error: {exc}", file=sys.stderr)
        return 1
    return 0


async def _run(app: App) -> None:
    """Start the MCP servers before the first turn, report readiness, then close them."""
    started = await start_mcp_servers(app)
    try:
        print(f"june {version('june')} ready (persona: {len(started.soul)} chars)")
    finally:
        await stop_mcp_servers(started)
