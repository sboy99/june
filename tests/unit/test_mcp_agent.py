"""MCP startup and shutdown steps of the agent builder."""

import asyncio
import sys
from dataclasses import replace
from pathlib import Path

import pytest

from fake_mcp import FakeMcpTransport, descriptor
from june.agent import build_agent, start_mcp_servers, stop_mcp_servers
from june.config import McpServerConfig, Settings
from june.llm import ToolCall
from june.shared import ConfigError
from june.shared.errors import SafetyDenied, ToolError
from june.tooling import ToolExecutor

pytestmark = pytest.mark.unit

SERVER_SCRIPT = str(Path(__file__).parent / "fake_mcp_server.py")


def make_app(tmp_path, *servers):
    persona = tmp_path / "SOUL.md"
    persona.write_text("be kind", encoding="utf-8")
    return build_agent(
        Settings(
            persona_path=persona,
            data_dir=tmp_path / "data",
            workspace_dir=tmp_path / "ws",
            sandbox_backend="local",
            mcp_servers=tuple(McpServerConfig(name=n, command="x") for n in servers),
        )
    )


def connector_for(transports):
    async def connect(config, workspace):
        outcome = transports[config.name]
        if isinstance(outcome, Exception):
            raise outcome
        return outcome

    return connect


def tool_names(app):
    return {d.name for d in app.tool_registry.definitions}


def test_build_agent_starts_nothing_and_has_no_mcp_tools(tmp_path):
    app = make_app(tmp_path, "docs")

    assert not any(name.startswith("mcp__") for name in tool_names(app))
    assert app.mcp_transports == ()


async def test_startup_adds_namespaced_high_risk_tools(tmp_path):
    app = make_app(tmp_path, "docs")
    transport = FakeMcpTransport("docs")

    started = await start_mcp_servers(app, connector_for({"docs": transport}))

    assert "mcp__docs__search" in tool_names(started)
    assert "run_command" in tool_names(started)
    assert started.tool_registry.risks["mcp__docs__search"] == "high"
    assert started.mcp_transports == (transport,)


async def test_gate_denies_started_tools_without_an_approver(tmp_path):
    app = make_app(tmp_path, "docs")
    started = await start_mcp_servers(app, connector_for({"docs": FakeMcpTransport("docs")}))

    with pytest.raises(SafetyDenied):
        await started.tool_runner.run(
            ToolCall(id="1", name="mcp__docs__search", arguments={"q": "x"})
        )


async def test_no_servers_configured_returns_the_app_unchanged(tmp_path):
    app = make_app(tmp_path)

    assert await start_mcp_servers(app, connector_for({})) is app


async def test_failed_server_is_logged_and_skipped(tmp_path, caplog):
    app = make_app(tmp_path, "bad", "docs")
    connector = connector_for(
        {"bad": ToolError("mcp bad: could not start"), "docs": FakeMcpTransport("docs")}
    )

    with caplog.at_level("WARNING"):
        started = await start_mcp_servers(app, connector)

    assert "mcp__docs__search" in tool_names(started)
    assert "bad" in caplog.text


async def test_server_failing_to_list_tools_is_closed_and_skipped(tmp_path):
    app = make_app(tmp_path, "docs")
    broken = FakeMcpTransport("docs", list_error=ToolError("mcp docs: timed out"))

    started = await start_mcp_servers(app, connector_for({"docs": broken}))

    assert broken.closed
    assert started.mcp_transports == ()


async def test_name_collision_between_servers_fails_loudly_and_closes_servers(tmp_path):
    app = make_app(tmp_path, "one", "two")
    clash = [descriptor("a b"), descriptor("a_b")]
    transports = {"one": FakeMcpTransport("one", clash), "two": FakeMcpTransport("two")}

    with pytest.raises(ConfigError, match="duplicate tool name"):
        await start_mcp_servers(app, connector_for(transports))

    assert all(t.closed for t in transports.values())


async def test_stop_closes_every_transport(tmp_path):
    app = make_app(tmp_path, "docs")
    transport = FakeMcpTransport("docs")
    started = await start_mcp_servers(app, connector_for({"docs": transport}))

    await stop_mcp_servers(started)

    assert transport.closed


async def test_real_stdio_server_adds_tools_and_runs_a_call(tmp_path):
    app = make_app(tmp_path)
    server = McpServerConfig(name="fake", command=sys.executable, args=(SERVER_SCRIPT, "ok"))
    settings = app.settings.model_copy(update={"mcp_servers": (server,)})
    configured = replace(app, settings=settings)

    started = await start_mcp_servers(configured)
    try:
        output = await ToolExecutor(started.tool_registry).run("mcp__fake__echo", {})
    finally:
        await stop_mcp_servers(started)

    assert output.startswith("[untrusted mcp content from fake/echo]\necho:")


async def test_cancellation_while_listing_tools_closes_the_transport(tmp_path):
    app = make_app(tmp_path, "docs")
    transport = FakeMcpTransport("docs", list_error=asyncio.CancelledError())

    with pytest.raises(asyncio.CancelledError):
        await start_mcp_servers(app, connector_for({"docs": transport}))

    assert transport.closed


async def test_stop_logs_a_warning_when_a_close_fails(tmp_path, caplog):
    app = make_app(tmp_path, "docs")
    transport = FakeMcpTransport("docs")
    started = await start_mcp_servers(app, connector_for({"docs": transport}))

    async def broken_close():
        raise OSError("boom secret")

    transport.close = broken_close  # type: ignore[method-assign]

    with caplog.at_level("WARNING"):
        await stop_mcp_servers(started)

    assert "docs" in caplog.text
    assert "secret" not in caplog.text


class _SpyIndex:
    """Wraps the real index and records `optimize` calls, optionally failing them."""

    def __init__(self, inner, fail=False):
        self._inner = inner
        self.optimize_calls = 0
        self._fail = fail

    async def optimize(self):
        self.optimize_calls += 1
        if self._fail:
            raise RuntimeError("disk I/O error")
        await self._inner.optimize()

    def __getattr__(self, name):
        return getattr(self._inner, name)


async def test_startup_optimizes_the_memory_index_once(tmp_path):
    app = make_app(tmp_path)
    spy = _SpyIndex(app.vector_index)

    await start_mcp_servers(replace(app, vector_index=spy))

    assert spy.optimize_calls == 1


async def test_startup_survives_a_failing_index_optimize(tmp_path, caplog):
    app = make_app(tmp_path)
    spy = _SpyIndex(app.vector_index, fail=True)

    started = await start_mcp_servers(replace(app, vector_index=spy))

    assert started.settings == app.settings
    assert "memory index optimize failed (RuntimeError)" in caplog.text
