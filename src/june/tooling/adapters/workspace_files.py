"""Confined file tools: read and write text files inside the Workspace only.

Every path is resolved (symlinks followed) and must stay inside the Workspace.
Errors name the tool and the reason, never file contents.

Assumption (check-then-use): paths are validated, then used, without holding a handle across the
two steps. The Workspace is assumed not to be modified concurrently by another process (for
example swapping a directory for a symlink between the check and the write). Defending against
that needs `openat`-style descriptor-relative operations and is out of scope here.
"""

from collections.abc import Iterable
from pathlib import Path

from june.shared.errors import ToolError
from june.tooling.adapters.atomic_write import write_atomically
from june.tooling.adapters.workspace_resolver import WorkspaceResolver, is_under

MAX_FILE_BYTES = 1024 * 1024


class LocalWorkspaceFiles:
    """`WorkspaceFiles` over the local filesystem, confined to one Workspace directory."""

    def __init__(
        self,
        workspace: Path,
        protected_roots: Iterable[Path] = (),
        max_bytes: int = MAX_FILE_BYTES,
    ) -> None:
        self._paths = WorkspaceResolver(workspace)
        self._protected = tuple(root.resolve() for root in protected_roots)
        self._max_bytes = max_bytes

    def read_text(self, path: str) -> str:
        target = self._paths.resolve("read_file", path)
        if not target.exists():
            raise ToolError("read_file: file not found")
        if not target.is_file():
            raise ToolError("read_file: path is not a file")
        try:
            with target.open("rb") as handle:
                data = handle.read(self._max_bytes + 1)
        except OSError as exc:
            raise ToolError("read_file: could not read the file") from exc
        if len(data) > self._max_bytes:
            raise ToolError(f"read_file: file is too large (limit {self._max_bytes} bytes)")
        try:
            return data.decode("utf-8")
        except UnicodeDecodeError as exc:
            raise ToolError("read_file: file is not valid UTF-8 text") from exc

    def write_text(self, path: str, content: str) -> int:
        data = content.encode("utf-8")
        if len(data) > self._max_bytes:
            raise ToolError(f"write_file: content is too large (limit {self._max_bytes} bytes)")
        target = self._paths.resolve("write_file", path)
        if any(is_under(target, root) for root in self._protected):
            raise ToolError("write_file: path is under a protected root")
        if target.is_dir():
            raise ToolError("write_file: path is a directory")
        write_atomically(target, data)
        return len(data)
