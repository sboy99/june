"""Command-line entry point: boots the app, reports readiness and exits."""

import argparse
import asyncio
import contextlib
import signal
import sys
from collections.abc import Sequence
from importlib.metadata import version
from typing import TextIO

from june.agent import Agent, build_agent, start_mcp_servers, stop_mcp_servers
from june.config import load_settings
from june.interfaces.cli.ask import AskRequest, parse_ask, run_ask
from june.interfaces.cli.chat import ChatRequest, parse_chat, run_chat
from june.interfaces.cli.errors import (
    EXIT_CODES_HELP,
    EXIT_INTERNAL_ERROR,
    EXIT_USAGE,
    command_parser,
    exit_code_for,
    parse_args,
    render_error,
    render_internal_error,
)
from june.interfaces.cli.jobs import parse_jobs_args, run_jobs
from june.interfaces.cli.signals import run_until_signalled
from june.observability import configure_logging, get_logger
from june.shared import AgentError, SystemClock, UuidGenerator

logger = get_logger(__name__)

ASK_COMMAND = "ask"
CHAT_COMMAND = "chat"
JOBS_COMMAND = "jobs"
SCHEDULER_COMMAND = "scheduler"


def _top_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="june",
        description="june agent. With no command, boots the app and prints a readiness line.",
        epilog=EXIT_CODES_HELP,
        formatter_class=argparse.RawDescriptionHelpFormatter,
    )
    parser.add_argument("--version", action="version", version=f"june {version('june')}")
    parser.add_argument(
        "command",
        nargs="?",
        choices=(ASK_COMMAND, CHAT_COMMAND, JOBS_COMMAND, SCHEDULER_COMMAND),
        help=(
            "ask: send one request; chat: talk interactively; "
            "jobs: manage scheduled Jobs; scheduler: run the Job runner"
        ),
    )
    return parser


def _scheduler_parser() -> argparse.ArgumentParser:
    return command_parser("june scheduler", "Run the Job runner.")


def main(
    argv: Sequence[str] | None = None,
    stdin: TextIO | None = None,
    stdout: TextIO | None = None,
    stderr: TextIO | None = None,
) -> int:
    """Run one `june` command and return its exit code (ADR 0019).

    The streams default to the process streams; tests inject their own.
    """
    args = list(sys.argv[1:] if argv is None else argv)
    stdin_stream = sys.stdin if stdin is None else stdin
    out = sys.stdout if stdout is None else stdout
    err = sys.stderr if stderr is None else stderr
    try:
        command, request = _parse_command(args, stdin_stream, out, err)
    except SystemExit as exc:
        return exc.code if isinstance(exc.code, int) else EXIT_USAGE
    try:
        settings = load_settings()
        configure_logging(settings.log_level, stream=err)
        app = build_agent(settings)
        if isinstance(request, AskRequest):
            return asyncio.run(run_until_signalled(run_ask(app, request, out, err)))
        if isinstance(request, ChatRequest):
            chat = run_chat(app, request, stdin_stream, out, err)
            return asyncio.run(run_until_signalled(chat))
        if command == JOBS_COMMAND:
            jobs = run_jobs(
                app.job_store,
                args[1:],
                clock=SystemClock(),
                ids=UuidGenerator(),
                stdout=out,
                stderr=err,
            )
            return asyncio.run(jobs)
        if command == SCHEDULER_COMMAND:
            asyncio.run(_serve_scheduler(app))
            return 0
        asyncio.run(_run(app, out))
    except AgentError as exc:
        print(render_error(exc), file=err)
        return exit_code_for(exc)
    except Exception as exc:
        logger.debug("unexpected error", exc_info=True)
        print(render_internal_error(exc), file=err)
        return EXIT_INTERNAL_ERROR
    return 0


def _parse_command(
    args: list[str], stdin: TextIO, out: TextIO, err: TextIO
) -> tuple[str | None, AskRequest | ChatRequest | None]:
    """Validate the whole command line before any app work; exits via `SystemExit`."""
    if args[:1] == [ASK_COMMAND]:
        return ASK_COMMAND, parse_ask(args[1:], stdin, out, err)
    if args[:1] == [CHAT_COMMAND]:
        return CHAT_COMMAND, parse_chat(args[1:], out, err)
    if args[:1] == [JOBS_COMMAND]:
        parse_jobs_args(args[1:], out, err)
        return JOBS_COMMAND, None
    if args[:1] == [SCHEDULER_COMMAND]:
        parse_args(_scheduler_parser(), args[1:], out, err)
        return SCHEDULER_COMMAND, None
    command: str | None = parse_args(_top_parser(), args, out, err).command
    return command, None


async def _run(app: Agent, stdout: TextIO) -> None:
    """Start the MCP servers before the first turn, report readiness, then close them."""
    started = await start_mcp_servers(app)
    try:
        print(f"june {version('june')} ready (persona: {len(started.soul)} chars)", file=stdout)
    finally:
        await stop_mcp_servers(started)


async def _run_scheduler(app: Agent) -> None:
    """Start the MCP servers, run the Job runner until cancelled, then stop the servers."""
    started = await start_mcp_servers(app)
    try:
        await started.job_runner.run()
    finally:
        await stop_mcp_servers(started)


async def _serve_scheduler(app: Agent) -> None:
    """Run the scheduler; SIGTERM cancels it like Ctrl-C, which triggers the graceful shutdown."""
    task = asyncio.ensure_future(_run_scheduler(app))
    asyncio.get_running_loop().add_signal_handler(signal.SIGTERM, task.cancel)
    with contextlib.suppress(asyncio.CancelledError):
        await task
