import asyncio
import dataclasses
import io
import json
import os
import signal
import sys
from pathlib import Path

import pytest

from june.interfaces import cli_session
from june.interfaces.cli import main
from june.runtime import ChatReply
from june.runtime.domain import LoopStop

pytestmark = pytest.mark.unit

FAKE_SERVER = str(Path(__file__).parent / "fake_mcp_server.py")
EXIT_INTERRUPTED = 130
EXIT_TERMINATED = 143


class Streams:
    def __init__(self, stdin: io.StringIO | None = None) -> None:
        self.stdin = io.StringIO() if stdin is None else stdin
        self.stdout = io.StringIO()
        self.stderr = io.StringIO()

    def run(self, *argv: str) -> int:
        return main(list(argv), self.stdin, self.stdout, self.stderr)


@pytest.fixture
def mcp_pid_file(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    persona = tmp_path / "SOUL.md"
    persona.write_text("be kind", encoding="utf-8")
    pid_file = tmp_path / "mcp.pid"
    server = {
        "name": "fake",
        "command": sys.executable,
        "args": [FAKE_SERVER, "pid_on_start"],
        "env": {"PID_FILE": str(pid_file)},
    }
    monkeypatch.setenv("JUNE_PERSONA_PATH", str(persona))
    monkeypatch.setenv("JUNE_DATA_DIR", str(tmp_path / "data"))
    monkeypatch.setenv("JUNE_SANDBOX_BACKEND", "local")
    monkeypatch.setenv("JUNE_LOG_LEVEL", "WARNING")
    monkeypatch.setenv("JUNE_MCP_SERVERS", json.dumps([server]))
    return pid_file


def assert_mcp_server_gone(pid_file: Path) -> None:
    pid = int(pid_file.read_text())
    with pytest.raises(ProcessLookupError):
        os.kill(pid, 0)


class SignallingChat:
    """The real Chat service, except a turn raises `sig` against this process and then hangs."""

    def __init__(self, real, sig: signal.Signals, events: list[str]) -> None:
        self._real = real
        self._sig = sig
        self._events = events

    async def start_session(self, user_id):
        return await self._real.start_session(user_id)

    async def chat(self, session, message):
        signal.raise_signal(self._sig)
        await asyncio.Event().wait()
        return ChatReply("", session, LoopStop.ANSWERED, None)

    def end_session(self, session):
        self._events.append("end")
        self._real.end_session(session)

    async def drain(self):
        self._events.append("drain")
        await self._real.drain()


class HangingCloser(SignallingChat):
    """Answers every turn; the Session closer raises `sig` and never finishes."""

    async def chat(self, session, message):
        return ChatReply("done", session, LoopStop.ANSWERED, None)

    async def drain(self):
        self._events.append("drain")
        signal.raise_signal(self._sig)
        await asyncio.Event().wait()


def wrap_chat(monkeypatch, wrapper) -> None:
    """Wrap the Chat service the command runs on, i.e. the one after the MCP servers started."""
    real_start = cli_session.start_mcp_servers

    async def start(app):
        started = await real_start(app)
        return dataclasses.replace(started, chat_service=wrapper(started.chat_service))

    monkeypatch.setattr(cli_session, "start_mcp_servers", start)


@pytest.mark.parametrize(
    ("sig", "code"),
    [(signal.SIGINT, EXIT_INTERRUPTED), (signal.SIGTERM, EXIT_TERMINATED)],
)
def test_ask_signal_during_the_turn_cleans_up_and_exits_with_the_signal_code(
    mcp_pid_file, monkeypatch, sig, code
):
    events: list[str] = []
    wrap_chat(monkeypatch, lambda real: SignallingChat(real, sig, events))
    streams = Streams()

    result = streams.run("ask", "hello")

    assert result == code
    assert events == ["end", "drain"]
    assert streams.stdout.getvalue() == ""
    assert_mcp_server_gone(mcp_pid_file)


class TermStdin(io.StringIO):
    def readline(self, size=-1):
        signal.raise_signal(signal.SIGTERM)
        return "never reached\n"


def test_chat_sigterm_at_the_prompt_cleans_up_and_exits_143(mcp_pid_file, monkeypatch):
    events: list[str] = []
    wrap_chat(monkeypatch, lambda real: SignallingChat(real, signal.SIGTERM, events))
    streams = Streams(TermStdin())

    result = streams.run("chat")

    assert result == EXIT_TERMINATED
    assert events == ["end", "drain"]
    assert_mcp_server_gone(mcp_pid_file)


def test_chat_sigterm_during_a_turn_cleans_up_and_exits_143(mcp_pid_file, monkeypatch):
    events: list[str] = []
    wrap_chat(monkeypatch, lambda real: SignallingChat(real, signal.SIGTERM, events))
    streams = Streams(io.StringIO("slow\nnext\n"))

    result = streams.run("chat")

    assert result == EXIT_TERMINATED
    assert events == ["end", "drain"]
    assert streams.stdout.getvalue() == ""
    assert_mcp_server_gone(mcp_pid_file)


def test_ask_ctrl_c_while_waiting_for_the_closer_abandons_the_wait_and_keeps_the_code(
    mcp_pid_file, monkeypatch
):
    wrap_chat(monkeypatch, lambda real: HangingCloser(real, signal.SIGINT, []))
    streams = Streams()

    result = streams.run("ask", "hello")

    assert result == 0
    assert streams.stdout.getvalue() == "done\n"
    assert "abandoned" in streams.stderr.getvalue()
    assert_mcp_server_gone(mcp_pid_file)


@pytest.mark.parametrize("command", [("ask", "hello"), ("chat",)])
def test_sigterm_while_waiting_for_the_closer_abandons_the_wait_and_exits_143(
    mcp_pid_file, monkeypatch, command
):
    wrap_chat(monkeypatch, lambda real: HangingCloser(real, signal.SIGTERM, []))
    streams = Streams(io.StringIO("hi\n"))

    result = streams.run(*command)

    assert result == EXIT_TERMINATED
    assert_mcp_server_gone(mcp_pid_file)


def test_chat_ctrl_c_while_waiting_for_the_closer_abandons_the_wait_and_exits_zero(
    mcp_pid_file, monkeypatch
):
    wrap_chat(monkeypatch, lambda real: HangingCloser(real, signal.SIGINT, []))
    streams = Streams(io.StringIO("hi\n"))

    result = streams.run("chat")

    assert result == 0
    assert streams.stdout.getvalue() == "done\n"
    assert_mcp_server_gone(mcp_pid_file)


@pytest.mark.parametrize("command", ["ask", "chat", "jobs", "scheduler"])
def test_help_lists_the_exit_code_table(mcp_pid_file, command):
    streams = Streams()

    result = streams.run(command, "--help")

    assert result == 0
    help_text = streams.stdout.getvalue()
    for row in ("130  interrupted", "143  terminated", "4  safety denied", "70  internal"):
        assert row in help_text


@pytest.mark.parametrize(
    ("command", "arguments"),
    [("ask", ("--user", "message")), ("chat", ("--user",))],
)
def test_help_lists_each_commands_arguments(mcp_pid_file, command, arguments):
    streams = Streams()

    streams.run(command, "--help")

    for argument in arguments:
        assert argument in streams.stdout.getvalue()
