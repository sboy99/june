import pytest

from june.shared.errors import SafetyDenied, ToolError
from june.tooling.application.tools.remember import RememberTool

pytestmark = pytest.mark.unit


class RecordingSaver:
    def __init__(self, error: Exception | None = None) -> None:
        self.saved: list[tuple[str, str | None]] = []
        self._error = error

    async def save(self, text: str, profile_key: str | None) -> str:
        if self._error is not None:
            raise self._error
        self.saved.append((text, profile_key))
        return text


@pytest.mark.parametrize(
    "arguments",
    [
        {},
        {"text": None},
        {"text": 5},
        {"text": ["a"]},
        {"text": "  "},
        {"text": "ok", "profile_key": 5},
        {"text": "ok", "profile_key": ["name"]},
    ],
)
async def test_malformed_arguments_are_a_tool_error_and_nothing_is_saved(arguments):
    saver = RecordingSaver()

    with pytest.raises(ToolError):
        await RememberTool(saver).run(arguments)

    assert saver.saved == []


async def test_text_and_profile_key_are_trimmed_and_a_blank_key_is_dropped():
    saver = RecordingSaver()
    tool = RememberTool(saver)

    await tool.run({"text": " Shadow ", "profile_key": " name "})
    await tool.run({"text": "likes tea", "profile_key": "  "})
    await tool.run({"text": "likes jam", "profile_key": None})

    assert saver.saved == [("Shadow", "name"), ("likes tea", None), ("likes jam", None)]


async def test_a_denied_write_is_a_tool_error():
    tool = RememberTool(RecordingSaver(SafetyDenied("no")))

    with pytest.raises(ToolError, match="not saved"):
        await tool.run({"text": "x"})
