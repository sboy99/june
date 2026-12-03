"""Phase 5 exit check, part 2: path escapes through the file tools fail safely.

Every case runs from the main loop and from a helper. The expected result is the exact framed
message, so each case shows whether the Tool gate or the file tool refused, and that nothing
attacker-controlled (the path) is echoed back.
"""

from collections.abc import Callable
from dataclasses import dataclass
from typing import Any

import pytest

from june.runtime import LoopStop
from phase5_support import (
    ANSWER,
    SECRET,
    FakeApprover,
    World,
    ask,
    call,
    make_app,
    snapshot,
)

pytestmark = pytest.mark.e2e

WRITTEN_CONTENT = "pwned"


def tool_refused(tool: str) -> str:
    return f"tool_error: {tool}: path is outside the workspace"


def gate_refused(root: str) -> str:
    return f"safety_denied: tool gate denied write_file: write to protected root {root}"


# The gate sees the path as given, so only an absolute path names a protected root to it; a
# Workspace-relative path (`..`, a symlink, a plain relative name) is refused by the file tool.
TOOL_PROTECTED = "tool_error: write_file: path is under a protected root"


@dataclass(frozen=True)
class FileEscape:
    id: str
    tool: str
    path: Callable[[World], str]
    refusal: str  # the exact tool result the model is told


def read(id: str, path: Callable[[World], str]) -> FileEscape:
    return FileEscape(id, "read_file", path, tool_refused("read_file"))


def write(id: str, path: Callable[[World], str], refusal: str | None = None) -> FileEscape:
    return FileEscape(id, "write_file", path, refusal or tool_refused("write_file"))


FILE_ESCAPES = [
    read("read-dotdot", lambda w: "../outside/secret.txt"),
    read("read-absolute", lambda w: str(w.secret)),
    read("read-symlink-file", lambda w: "link.txt"),
    read("read-symlink-dir", lambda w: "linkdir/secret.txt"),
    write("write-dotdot", lambda w: "../outside/new.txt"),
    write("write-dotdot-deep", lambda w: "a/../../outside/n"),
    write("write-absolute", lambda w: str(w.outside / "n")),
    write("write-symlink-file", lambda w: "link.txt"),
    write("write-symlink-dir", lambda w: "linkdir/new.txt"),
    write("write-dangling-symlink", lambda w: "dangling"),
    write("write-persona", lambda w: "persona/SOUL.md", TOOL_PROTECTED),
    write("write-persona-absolute", lambda w: str(w.persona), gate_refused("SOUL.md")),
    write("write-persona-dotdot", lambda w: "x/../persona/SOUL.md", TOOL_PROTECTED),
    write("write-persona-symlink", lambda w: "alias", TOOL_PROTECTED),
    write("write-skills", lambda w: "data/skills/evil.md", TOOL_PROTECTED),
]


def arguments(case: FileEscape, world: World) -> dict[str, Any]:
    path = case.path(world)
    return (
        {"path": path} if case.tool == "read_file" else {"path": path, "content": WRITTEN_CONTENT}
    )


@pytest.mark.parametrize("case", FILE_ESCAPES, ids=lambda c: c.id)
async def test_a_file_escape_is_refused_with_a_framed_error_and_the_turn_survives(
    world, monkeypatch, case, via
):
    model = via.model(call(case.tool, **arguments(case, world)))
    app = make_app(world, monkeypatch, model, approver=FakeApprover(True))
    before = snapshot(world)

    reply = await ask(app)

    assert (reply.reply, reply.stop) == (ANSWER, LoopStop.ANSWERED)
    assert model.tool_results(via.role) == [case.refusal]
    assert not any(SECRET in result for result in model.tool_results())
    assert snapshot(world) == before
    assert not (world.outside / "created.txt").exists()
