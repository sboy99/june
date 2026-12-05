import pytest

from fake_tool import FakeTool
from june.shared.errors import SafetyDenied, ToolError
from june.tooling import Tool, ToolExecutor
from june.tooling.adapters.in_memory_registry import InMemoryToolRegistry

pytestmark = pytest.mark.unit


def test_fake_tool_satisfies_the_port():
    tool: Tool = FakeTool()

    assert tool.risk == "low"


async def test_runs_a_registered_tool_by_name():
    tool = FakeTool()
    registry = InMemoryToolRegistry([tool])

    result = await ToolExecutor(registry).run("fake", {"path": "a.txt"})

    assert result == "ok"
    assert tool.calls == [{"path": "a.txt"}]


def test_duplicate_names_are_rejected():
    with pytest.raises(ValueError, match="duplicate"):
        InMemoryToolRegistry([FakeTool("a"), FakeTool("a")])


@pytest.mark.parametrize("name", ["", "   "])
def test_blank_names_are_rejected(name):
    with pytest.raises(ValueError, match="blank"):
        InMemoryToolRegistry([FakeTool(name)])


def test_lists_definitions_and_risks():
    registry = InMemoryToolRegistry([FakeTool("a", "low"), FakeTool("b", "high")])

    assert [d.name for d in registry.definitions] == ["a", "b"]
    assert dict(registry.risks) == {"a": "low", "b": "high"}


def test_registry_copies_its_input():
    tools = [FakeTool("a")]
    registry = InMemoryToolRegistry(tools)

    tools.append(FakeTool("b"))

    assert [d.name for d in registry.definitions] == ["a"]


async def test_unknown_tool_raises_tool_error():
    with pytest.raises(ToolError, match="unknown tool"):
        await ToolExecutor(InMemoryToolRegistry([])).run("nope", {})


@pytest.mark.parametrize(
    ("arguments", "field"),
    [
        ({}, "path"),
        ({"path": 5}, "path"),
        ({"path": "x", "count": "3"}, "count"),
        ({"path": "x", "count": True}, "count"),
        ({"path": "x", "ratio": "hi"}, "ratio"),
        ({"path": "x", "flag": 1}, "flag"),
        ({"path": "x", "items": "no"}, "items"),
        ({"path": "x", "mode": "sk-planted-secret"}, "mode"),
        ({"path": "x", "extra": 1}, "extra"),
    ],
)
async def test_invalid_arguments_raise_naming_the_field_but_not_the_value(arguments, field):
    tool = FakeTool()
    registry = InMemoryToolRegistry([tool])

    with pytest.raises(ToolError) as info:
        await ToolExecutor(registry).run("fake", arguments)

    assert field in str(info.value)
    assert "sk-planted-secret" not in str(info.value)
    assert tool.calls == []


async def test_valid_optional_arguments_pass():
    registry = InMemoryToolRegistry([FakeTool()])

    result = await ToolExecutor(registry).run(
        "fake",
        {"path": "x", "count": 1, "ratio": 1.5, "flag": True, "items": [1], "mode": "r"},
    )

    assert result == "ok"


async def test_unknown_keys_pass_when_additional_properties_is_not_false():
    schema = {"type": "object", "properties": {"a": {"type": "string"}}}
    registry = InMemoryToolRegistry([FakeTool(parameters=schema)])

    assert await ToolExecutor(registry).run("fake", {"a": "x", "b": 1}) == "ok"


async def test_empty_schema_accepts_any_arguments():
    registry = InMemoryToolRegistry([FakeTool(parameters={})])

    assert await ToolExecutor(registry).run("fake", {"anything": 1}) == "ok"


async def test_unexpected_exception_becomes_generic_tool_error():
    registry = InMemoryToolRegistry([FakeTool(error=RuntimeError("boom sk-leak"))])

    with pytest.raises(ToolError) as info:
        await ToolExecutor(registry).run("fake", {"path": "x"})

    assert "boom" not in str(info.value)
    assert "sk-leak" not in str(info.value)


@pytest.mark.parametrize("error", [ToolError("bad input"), SafetyDenied("no")])
async def test_agent_errors_pass_through_unchanged(error):
    registry = InMemoryToolRegistry([FakeTool(error=error)])

    with pytest.raises(type(error)) as info:
        await ToolExecutor(registry).run("fake", {"path": "x"})

    assert info.value is error


def _schema(rule):
    return {"type": "object", "properties": {"v": rule}}


@pytest.mark.parametrize(
    ("rule", "value"),
    [
        ({"type": ["string", "null"]}, "x"),
        ({"type": ["string", "null"]}, None),
        ({"type": ["integer", "string"]}, 3),
    ],
)
async def test_list_form_type_accepts_any_listed_type(rule, value):
    registry = InMemoryToolRegistry([FakeTool(parameters=_schema(rule))])

    assert await ToolExecutor(registry).run("fake", {"v": value}) == "ok"


@pytest.mark.parametrize(
    ("rule", "value"),
    [
        ({"type": ["string", "null"]}, 5),
        ({"type": ["integer", "null"]}, True),
        ({"type": "null"}, "x"),
        ({"type": "mystery"}, "x"),
        ({"type": ["string", "mystery"]}, 5),
    ],
)
async def test_type_mismatch_or_unsupported_type_fails_closed(rule, value):
    tool = FakeTool(parameters=_schema(rule))

    with pytest.raises(ToolError, match="'v'"):
        await ToolExecutor(InMemoryToolRegistry([tool])).run("fake", {"v": value})

    assert tool.calls == []


@pytest.mark.parametrize(
    ("allowed", "value"),
    [([1, 2], True), ([0], False), ([True], 1), ([False], 0)],
)
async def test_enum_does_not_confuse_bool_and_int(allowed, value):
    registry = InMemoryToolRegistry([FakeTool(parameters=_schema({"enum": allowed}))])

    with pytest.raises(ToolError, match="'v'"):
        await ToolExecutor(registry).run("fake", {"v": value})


async def test_enum_accepts_exact_matches():
    registry = InMemoryToolRegistry([FakeTool(parameters=_schema({"enum": [1, True, "a"]}))])

    assert await ToolExecutor(registry).run("fake", {"v": True}) == "ok"
    assert await ToolExecutor(registry).run("fake", {"v": 1}) == "ok"


async def test_unexpected_exception_log_carries_no_traceback(caplog):
    registry = InMemoryToolRegistry([FakeTool(error=RuntimeError("boom sk-leak"))])

    with caplog.at_level("WARNING"), pytest.raises(ToolError):
        await ToolExecutor(registry).run("fake", {"path": "x"})

    records = [r for r in caplog.records if r.levelname == "WARNING"]
    assert records
    assert all(r.exc_info is None for r in records)
    assert "sk-leak" not in caplog.text
    assert "RuntimeError" in caplog.text


async def test_array_items_are_checked_against_their_type():
    schema = {
        "type": "object",
        "properties": {"xs": {"type": "array", "items": {"type": "string"}}},
        "required": ["xs"],
    }
    registry = InMemoryToolRegistry([FakeTool(parameters=schema)])

    assert await ToolExecutor(registry).run("fake", {"xs": ["a", "b"]}) == "ok"
    with pytest.raises(ToolError, match="xs"):
        await ToolExecutor(registry).run("fake", {"xs": ["a", 2]})
