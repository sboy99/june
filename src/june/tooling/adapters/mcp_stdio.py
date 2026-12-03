"""Stdio MCP transport: launches one MCP server and speaks newline-delimited JSON-RPC to it.

The protocol is spoken in-house (initialize, initialized notification, tools/list, tools/call), so
no SDK is needed. The server starts without a shell, with a scrubbed environment plus only the
variables the operator listed, the Workspace as working directory and its own process group, which
is killed on close, on timeout and on any message that cannot be trusted. This limits the
environment only; the server still runs as the process user. Errors name a safe reason and never
echo server output or stderr.
"""

import asyncio
import contextlib
import json
import os
import signal
from collections.abc import Mapping, Sequence
from pathlib import Path
from typing import Any

from june.observability import get_logger
from june.shared.errors import ToolError
from june.tooling.adapters.local_sandbox import scrubbed_environment
from june.tooling.ports import McpCallResult, McpToolDescriptor

CALL_TIMEOUT_SECONDS = 30.0
STARTUP_TIMEOUT_SECONDS = 10.0
MAX_OUTPUT_BYTES = 64 * 1024
MAX_LINE_BYTES = 1024 * 1024
MAX_LIST_PAGES = 10
PROTOCOL_VERSION = "2025-06-18"
CLIENT_VERSION = "0"
NON_TEXT_NOTE = "[non-text content omitted]"
_STDERR_CHUNK_BYTES = 8192
_CLOSE_WAIT_SECONDS = 2.0
_METHOD_NOT_FOUND = -32601

_log = get_logger(__name__)


class StdioMcpTransport:
    """One MCP server reached over the stdin and stdout of a subprocess it owns."""

    def __init__(
        self,
        name: str,
        process: asyncio.subprocess.Process,
        call_timeout: float = CALL_TIMEOUT_SECONDS,
        max_output_bytes: int = MAX_OUTPUT_BYTES,
    ) -> None:
        self.server_name = name
        self._process = process
        self._call_timeout = call_timeout
        self._max_output_bytes = max_output_bytes
        self._next_id = 0
        self._lock = asyncio.Lock()
        self._closed = False
        self._stderr_task = asyncio.create_task(self._discard_stderr())

    async def list_tools(self) -> Sequence[McpToolDescriptor]:
        tools: list[McpToolDescriptor] = []
        cursor: str | None = None
        for _ in range(MAX_LIST_PAGES):
            params = {} if cursor is None else {"cursor": cursor}
            result = await self._request("tools/list", params)
            entries = result.get("tools")
            if not isinstance(entries, list):
                raise self._failure("sent an invalid tool list", kill=True)
            tools.extend(d for e in entries if (d := _descriptor(self.server_name, e)) is not None)
            cursor = result.get("nextCursor")
            if not isinstance(cursor, str) or not cursor:
                break
        return tuple(tools)

    async def call_tool(self, name: str, arguments: Mapping[str, Any]) -> McpCallResult:
        result = await self._request("tools/call", {"name": name, "arguments": dict(arguments)})
        content = result.get("content")
        if not isinstance(content, list):
            raise self._failure("sent an invalid tool result", kill=True)
        text = "\n".join(_block_text(block) for block in content)
        encoded = text.encode("utf-8")
        truncated = len(encoded) > self._max_output_bytes
        if truncated:
            text = encoded[: self._max_output_bytes].decode("utf-8", errors="ignore")
        return McpCallResult(text=text, is_error=result.get("isError") is True, truncated=truncated)

    async def initialize(self) -> None:
        """The MCP handshake: `initialize`, then the `initialized` notification."""
        await self._request(
            "initialize",
            {
                "protocolVersion": PROTOCOL_VERSION,
                "capabilities": {},
                "clientInfo": {"name": "june", "version": CLIENT_VERSION},
            },
        )
        await self._send({"jsonrpc": "2.0", "method": "notifications/initialized"})

    async def close(self) -> None:
        self._closed = True
        self._kill()
        self._stderr_task.cancel()
        # gather hands back the stderr task's own cancellation but still raises ours.
        await asyncio.gather(self._stderr_task, return_exceptions=True)
        with contextlib.suppress(TimeoutError, OSError):
            async with asyncio.timeout(_CLOSE_WAIT_SECONDS):
                await self._process.wait()
        if self._process.stdin is not None:
            with contextlib.suppress(OSError, RuntimeError):
                self._process.stdin.close()

    def _failure(self, reason: str, kill: bool = False) -> ToolError:
        if kill:
            self._kill()
        return self._server_error(reason)

    def _server_error(self, reason: str) -> ToolError:
        return ToolError(f"mcp {self.server_name}: server {reason}")

    def _kill(self) -> None:
        with contextlib.suppress(ProcessLookupError, PermissionError):
            os.killpg(self._process.pid, signal.SIGKILL)

    async def _discard_stderr(self) -> None:
        stream = self._process.stderr
        if stream is None:
            return
        while await stream.read(_STDERR_CHUNK_BYTES):
            pass

    async def _request(self, method: str, params: Mapping[str, Any]) -> Mapping[str, Any]:
        async with self._lock:
            if self._closed or self._process.returncode is not None:
                raise self._server_error("is not running")
            self._next_id += 1
            request_id = self._next_id
            await self._send(
                {"jsonrpc": "2.0", "id": request_id, "method": method, "params": params}
            )
            try:
                async with asyncio.timeout(self._call_timeout):
                    return await self._await_response(request_id)
            except TimeoutError:
                raise self._failure("timed out", kill=True) from None

    async def _send(self, message: Mapping[str, Any]) -> None:
        stdin = self._process.stdin
        if stdin is None:
            raise self._failure("closed its connection")
        try:
            stdin.write(json.dumps(message).encode("utf-8") + b"\n")
            await stdin.drain()
        except (ConnectionError, OSError):
            raise self._failure("closed its connection", kill=True) from None

    async def _await_response(self, request_id: int) -> Mapping[str, Any]:
        while True:
            message = await self._read_message()
            if "method" in message:
                await self._answer_server_message(message)
                continue
            if message.get("id") != request_id:
                continue
            if "error" in message:
                raise self._failure("returned a protocol error")
            result = message.get("result")
            if not isinstance(result, dict):
                raise self._failure("sent an invalid response", kill=True)
            return result

    async def _answer_server_message(self, message: Mapping[str, Any]) -> None:
        """Server requests get "method not found" (no sampling, roots or elicitation)."""
        if "id" not in message:
            return
        error = {"code": _METHOD_NOT_FOUND, "message": "method not found"}
        await self._send({"jsonrpc": "2.0", "id": message["id"], "error": error})

    async def _read_message(self) -> Mapping[str, Any]:
        stream = self._process.stdout
        if stream is None:
            raise self._failure("closed its connection")
        try:
            line = await stream.readline()
        except ValueError:
            raise self._failure("sent a line that is too long", kill=True) from None
        if not line:
            raise self._failure("closed its connection", kill=True)
        try:
            message = json.loads(line)
        except ValueError:
            raise self._failure("sent invalid JSON", kill=True) from None
        if not isinstance(message, dict):
            raise self._failure("sent an invalid message", kill=True)
        return message


def _descriptor(server: str, entry: object) -> McpToolDescriptor | None:
    if not isinstance(entry, dict):
        _log.warning("mcp server %s: dropped a tool entry that is not an object", server)
        return None
    name, description, schema = (
        entry.get("name"),
        entry.get("description"),
        entry.get("inputSchema"),
    )
    if not isinstance(name, str) or not name:
        _log.warning("mcp server %s: dropped a tool entry without a name", server)
        return None
    return McpToolDescriptor(
        name=name,
        description=description if isinstance(description, str) else "",
        input_schema=schema if isinstance(schema, dict) else {"type": "object"},
    )


def _block_text(block: object) -> str:
    if (
        isinstance(block, dict)
        and block.get("type") == "text"
        and isinstance(block.get("text"), str)
    ):
        return str(block["text"])
    return NON_TEXT_NOTE


def server_environment(workspace: Path, explicit: Mapping[str, str]) -> Mapping[str, str]:
    """The scrubbed sandbox environment plus only the variables listed for this server."""
    return {**scrubbed_environment(workspace), **explicit}


async def connect_stdio(
    *,
    name: str,
    command: str,
    args: Sequence[str],
    env: Mapping[str, str],
    workspace: Path,
    call_timeout: float = CALL_TIMEOUT_SECONDS,
    startup_timeout: float = STARTUP_TIMEOUT_SECONDS,
    max_output_bytes: int = MAX_OUTPUT_BYTES,
) -> StdioMcpTransport:
    """Start the server and complete the handshake; on any failure the process is stopped."""
    resolved = workspace.resolve()
    try:
        process = await asyncio.create_subprocess_exec(
            command,
            *args,
            stdin=asyncio.subprocess.PIPE,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
            cwd=resolved,
            env=dict(server_environment(resolved, env)),
            start_new_session=True,
            limit=MAX_LINE_BYTES,
        )
    except OSError as exc:
        raise ToolError(f"mcp {name}: could not start server: {exc.strerror}") from exc
    transport = StdioMcpTransport(name, process, call_timeout, max_output_bytes)
    try:
        async with asyncio.timeout(startup_timeout):
            await transport.initialize()
    except TimeoutError:
        await transport.close()
        raise ToolError(f"mcp {name}: server timed out during startup") from None
    except BaseException:
        await transport.close()
        raise
    return transport
