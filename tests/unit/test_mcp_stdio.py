"""Stdio MCP transport against a real subprocess running a tiny fake server."""

import asyncio
import os
import sys
from pathlib import Path

import pytest

from june.shared.errors import ToolError
from june.tooling.adapters.mcp_stdio import StdioMcpTransport, _descriptor, connect_stdio

pytestmark = pytest.mark.unit

SERVER = str(Path(__file__).parent / "fake_mcp_server.py")


async def connect(tmp_path, mode="ok", env=None, call_timeout=5.0, startup_timeout=5.0, **kwargs):
    return await connect_stdio(
        name="fake",
        command=sys.executable,
        args=[SERVER, mode],
        env=env or {},
        workspace=tmp_path,
        call_timeout=call_timeout,
        startup_timeout=startup_timeout,
        **kwargs,
    )


@pytest.fixture
async def opened(tmp_path):
    transports: list[StdioMcpTransport] = []

    async def open_one(mode="ok", **kwargs):
        transport = await connect(tmp_path, mode, **kwargs)
        transports.append(transport)
        return transport

    yield open_one
    for transport in transports:
        await transport.close()


def pid_alive(pid: int) -> bool:
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        return False
    return True


async def test_handshake_and_listing_follow_cursors(opened):
    transport = await opened()

    tools = await transport.list_tools()

    assert transport.server_name == "fake"
    assert [t.name for t in tools] == ["first", "echo"]


async def test_server_requests_and_notifications_do_not_break_the_exchange(opened):
    transport = await opened("noisy")

    result = await transport.call_tool("echo", {"a": 1})

    assert result.text == 'echo:{"a": 1}'


async def test_call_returns_joined_text(opened):
    transport = await opened()

    result = await transport.call_tool("echo", {"a": 1})

    assert (result.text, result.is_error, result.truncated) == ('echo:{"a": 1}', False, False)


async def test_non_text_content_is_replaced_by_a_note(opened):
    transport = await opened("mixed")

    result = await transport.call_tool("echo", {})

    assert result.text == "one\n[non-text content omitted]\ntwo"


async def test_server_error_flag_is_reported(opened):
    transport = await opened("is_error")

    result = await transport.call_tool("echo", {})

    assert (result.text, result.is_error) == ("bad thing", True)


async def test_output_over_the_cap_is_truncated(opened):
    transport = await opened("big_text", max_output_bytes=1000)

    result = await transport.call_tool("echo", {})

    assert result.truncated and len(result.text.encode()) <= 1000


async def test_crashing_server_raises_a_safe_tool_error(opened):
    transport = await opened("crash_on_call")

    with pytest.raises(ToolError, match="mcp fake: server closed its connection"):
        await transport.call_tool("echo", {})
    with pytest.raises(ToolError, match="not running"):
        await transport.call_tool("echo", {})


async def test_invalid_json_raises_without_echoing_it(opened):
    transport = await opened("bad_json")

    with pytest.raises(ToolError) as caught:
        await transport.call_tool("echo", {})

    assert "not json" not in str(caught.value)
    assert "invalid" in str(caught.value)


async def test_protocol_error_does_not_leak_the_server_message(opened):
    transport = await opened("rpc_error")

    with pytest.raises(ToolError) as caught:
        await transport.call_tool("echo", {})

    assert "LEAK-ME" not in str(caught.value)


async def test_oversized_line_is_rejected(opened):
    transport = await opened("huge_line")

    with pytest.raises(ToolError, match="too long"):
        await transport.call_tool("echo", {})


async def test_hung_server_times_out_and_its_process_is_gone(opened, tmp_path):
    pid_file = tmp_path / "pid"
    transport = await opened("hang_on_call", env={"PID_FILE": str(pid_file)}, call_timeout=0.5)

    with pytest.raises(ToolError, match="timed out"):
        await transport.call_tool("echo", {})

    pid = int(pid_file.read_text())
    for _ in range(50):
        if not pid_alive(pid):
            break
        await asyncio.sleep(0.1)
    assert not pid_alive(pid)


async def test_environment_is_scrubbed_and_explicit_variables_pass(opened, tmp_path, monkeypatch):
    monkeypatch.setenv("JUNE_PLANTED_SECRET", "sk-planted-secret-1234567890")
    transport = await opened("env_report", env={"MY_SETTING": "yes"})

    result = await transport.call_tool("echo", {})

    environment, _, cwd = result.text.rpartition("|")
    assert "JUNE_PLANTED_SECRET" not in environment
    assert "sk-planted" not in environment
    assert '"MY_SETTING": "yes"' in environment
    assert Path(cwd).resolve() == tmp_path.resolve()


async def test_chatty_stderr_does_not_block_the_server(opened):
    transport = await opened("chatty")

    result = await transport.call_tool("echo", {})

    assert result.text.startswith("echo:")


async def test_close_stops_the_process_and_later_calls_fail(opened):
    transport = await opened()

    await transport.close()
    await transport.close()

    with pytest.raises(ToolError, match="not running"):
        await transport.call_tool("echo", {})


async def test_server_that_exits_during_startup_fails_to_connect(tmp_path):
    with pytest.raises(ToolError, match="mcp fake"):
        await connect(tmp_path, "exit_on_init")


async def test_server_that_never_answers_the_handshake_hits_the_startup_timeout(tmp_path):
    with pytest.raises(ToolError, match="timed out"):
        await connect(tmp_path, "hang_on_init", startup_timeout=0.5)


async def test_missing_command_raises_a_tool_error(tmp_path):
    with pytest.raises(ToolError, match="could not start"):
        await connect_stdio(
            name="fake",
            command="/nonexistent/binary",
            args=[],
            env={},
            workspace=tmp_path,
            call_timeout=1.0,
            startup_timeout=1.0,
        )


async def test_close_does_not_swallow_cancellation(opened):
    transport = await opened()
    never = asyncio.Event()

    async def hang():
        await never.wait()

    transport._process.wait = hang  # type: ignore[method-assign]
    task = asyncio.create_task(transport.close())
    await asyncio.sleep(0.05)
    task.cancel()

    with pytest.raises(asyncio.CancelledError):
        await task


async def test_dropped_tool_entries_are_logged_without_their_content(caplog):
    with caplog.at_level("WARNING"):
        assert _descriptor("fake", "secret-text") is None
        assert _descriptor("fake", {"name": ""}) is None

    assert "fake" in caplog.text
    assert "secret-text" not in caplog.text
