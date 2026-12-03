import pytest

from june import config
from june.shared import ConfigError

pytestmark = pytest.mark.unit


def test_mcp_servers_default_to_none(monkeypatch):
    monkeypatch.delenv("JUNE_MCP_SERVERS", raising=False)

    assert config.Settings(_env_file=None).mcp_servers == ()


def test_mcp_servers_are_parsed_from_json(monkeypatch):
    monkeypatch.setenv(
        "JUNE_MCP_SERVERS",
        '[{"name": "docs", "command": "mcp-docs", "args": ["--x"], "env": {"K": "v"}}]',
    )

    (server,) = config.load_settings().mcp_servers

    assert (server.name, server.command, server.args, server.env) == (
        "docs",
        "mcp-docs",
        ("--x",),
        {"K": "v"},
    )


@pytest.mark.parametrize(
    "value",
    [
        '[{"name": "a", "command": "x"}, {"name": "a", "command": "y"}]',
        '[{"name": "bad name", "command": "x"}]',
        '[{"name": "a__b", "command": "x"}]',
        '[{"name": "a", "command": "  "}]',
        '[{"name": "a"}]',
        "not json",
    ],
)
def test_invalid_mcp_servers_are_a_config_error(monkeypatch, value):
    monkeypatch.setenv("JUNE_MCP_SERVERS", value)

    with pytest.raises(ConfigError):
        config.load_settings()
