"""Shared builders for tone policy tests: a built agent whose model replies are scripted."""

from june.agent import build_agent
from june.config import Settings
from june.llm.adapters.mock import MockChatModel
from june.runtime import AgentLoop


class ScriptedRewriter:
    """A `ReplyRewriter` that returns scripted rewrites in order and records its calls."""

    def __init__(self, *rewrites: str | Exception) -> None:
        self._rewrites = list(rewrites)
        self.calls: list[tuple[str, str]] = []

    async def rewrite(self, reply: str, category: str) -> str:
        self.calls.append((reply, category))
        step = self._rewrites.pop(0)
        if isinstance(step, Exception):
            raise step
        return step


def make_service(tmp_path, script, rewriter=None, **settings):
    """(service, model, app): a chat service whose agent loop replays `script`."""
    persona = tmp_path / "SOUL.md"
    persona.write_text("be kind", encoding="utf-8")
    app = build_agent(Settings(persona_path=persona, data_dir=tmp_path / "data", **settings))
    model = MockChatModel(script)
    service = app.chat_service.with_agent_loop(AgentLoop(model, None))
    service._rewriter = rewriter if rewriter is not None else ScriptedRewriter()
    return service, model, app
