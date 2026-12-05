"""Resolves model-supplied paths and refuses any that leave the Workspace."""

from pathlib import Path

from june.shared.errors import ToolError


def is_under(target: Path, root: Path) -> bool:
    """Case-insensitive `is_relative_to`, safe on case-insensitive filesystems (macOS APFS)."""
    folded_target = tuple(part.casefold() for part in target.parts)
    folded_root = tuple(part.casefold() for part in root.parts)
    return folded_target[: len(folded_root)] == folded_root


class WorkspaceResolver:
    """Resolves model-supplied paths and refuses any that leave the Workspace."""

    def __init__(self, workspace: Path) -> None:
        self._root = workspace.resolve()

    def resolve(self, tool: str, path: str) -> Path:
        """Return the fully resolved target, or raise `ToolError` if it escapes the Workspace.

        A relative `path` is taken from the Workspace root. Resolution follows every symlink,
        including a dangling final link, so the check sees where an operation would land.
        """
        if not path.strip() or "\0" in path:
            raise ToolError(f"{tool}: invalid path")
        try:
            target = (self._root / path).resolve()
        except (OSError, RuntimeError) as exc:
            raise ToolError(f"{tool}: path could not be resolved") from exc
        if not target.is_relative_to(self._root):
            raise ToolError(f"{tool}: path is outside the workspace")
        return target
