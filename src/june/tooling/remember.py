"""The `remember` tool: stores a Fact for the current user during a turn (Remember tool)."""

from collections.abc import Mapping
from typing import Any

from june.shared.errors import SafetyDenied, ToolError
from june.tooling.ports import FactSaver, RiskLevel, ToolDefinition

DESCRIPTION = (
    "Remember a fact about the user for future sessions. Call it when the user asks to save, "
    "note or remember something, or states a lasting personal fact. Set profile_key for a "
    "single-valued attribute (name, timezone) so a new value replaces the old one. "
    "Never store secrets."
)


def _clean_key(value: object) -> str | None:
    key = str(value).strip() if value is not None else ""
    return key or None


class RememberTool:
    """Saves one Fact through a `FactSaver`; a denied write is a tool error the model can read."""

    risk: RiskLevel = "low"
    definition = ToolDefinition(
        name="remember",
        description=DESCRIPTION,
        parameters={
            "type": "object",
            "properties": {
                "text": {"type": "string", "description": "The fact, as a short statement."},
                "profile_key": {
                    "type": "string",
                    "description": "Optional label for a single-valued attribute, e.g. name.",
                },
            },
            "required": ["text"],
            "additionalProperties": False,
        },
    )

    def __init__(self, saver: FactSaver) -> None:
        self._saver = saver

    async def run(self, arguments: Mapping[str, Any]) -> str:
        text = str(arguments["text"]).strip()
        if not text:
            raise ToolError("invalid arguments: text must not be blank")
        profile_key = _clean_key(arguments.get("profile_key"))
        try:
            stored = await self._saver.save(text, profile_key)
        except SafetyDenied as exc:
            raise ToolError("not saved: the memory safety check denied this text") from exc
        label = f" (profile key: {profile_key})" if profile_key else ""
        return f"saved{label}: {stored}"
