"""One contract suite run against every `ToolRegistry` adapter."""

from collections.abc import Callable, Iterable

import pytest

from fake_tool import FakeTool
from june.tooling import Tool, ToolRegistry
from june.tooling.adapters.in_memory_registry import InMemoryToolRegistry

pytestmark = pytest.mark.contract

FACTORIES: list[tuple[str, Callable[[Iterable[Tool]], ToolRegistry]]] = [
    ("in_memory", InMemoryToolRegistry),
]


@pytest.fixture(params=[pytest.param(f, id=name) for name, f in FACTORIES])
def make_registry(request: pytest.FixtureRequest) -> Callable[[Iterable[Tool]], ToolRegistry]:
    return request.param


def test_get_returns_the_tool_by_name(make_registry):
    tool = FakeTool("a")

    assert make_registry([tool]).get("a") is tool


def test_get_returns_none_for_an_unknown_name(make_registry):
    assert make_registry([FakeTool("a")]).get("b") is None


def test_definitions_and_risks_cover_every_tool(make_registry):
    registry = make_registry([FakeTool("a", "low"), FakeTool("b", "high")])

    assert [d.name for d in registry.definitions] == ["a", "b"]
    assert dict(registry.risks) == {"a": "low", "b": "high"}


@pytest.mark.parametrize("name", ["", "  "])
def test_blank_names_are_refused(make_registry, name):
    with pytest.raises(ValueError, match="blank"):
        make_registry([FakeTool(name)])


def test_duplicate_names_are_refused(make_registry):
    with pytest.raises(ValueError, match="duplicate tool name: a"):
        make_registry([FakeTool("a"), FakeTool("a")])


def test_with_tools_returns_a_new_registry_and_keeps_the_original(make_registry):
    original = make_registry([FakeTool("a")])

    extended = original.with_tools([FakeTool("b")])

    assert [d.name for d in extended.definitions] == ["a", "b"]
    assert [d.name for d in original.definitions] == ["a"]


def test_with_tools_refuses_a_duplicate_name(make_registry):
    with pytest.raises(ValueError, match="duplicate tool name: a"):
        make_registry([FakeTool("a")]).with_tools([FakeTool("a")])
