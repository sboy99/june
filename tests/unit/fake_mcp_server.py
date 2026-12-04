"""A tiny stdio MCP server for tests. Usage: fake_mcp_server.py <mode>.

Modes: ok, crash_on_call, hang_on_call, huge_line, bad_json, rpc_error, big_text, mixed, is_error,
env_report, chatty, hang_on_init, exit_on_init, noisy.
"""

import json
import os
import sys
import time

MODE = sys.argv[1] if len(sys.argv) > 1 else "ok"


def send(message: dict) -> None:
    sys.stdout.write(json.dumps(message) + "\n")
    sys.stdout.flush()


def text_result(request_id: int, text: str, is_error: bool = False) -> None:
    send(
        {
            "jsonrpc": "2.0",
            "id": request_id,
            "result": {"content": [{"type": "text", "text": text}], "isError": is_error},
        }
    )


def handle_call(request_id: int, params: dict) -> None:
    if MODE == "crash_on_call":
        os._exit(3)
    if MODE == "hang_on_call":
        with open(os.environ["PID_FILE"], "w") as handle:
            handle.write(str(os.getpid()))
        time.sleep(60)
    if MODE == "huge_line":
        sys.stdout.write("x" * 5_000_000 + "\n")
        sys.stdout.flush()
        return
    if MODE == "bad_json":
        sys.stdout.write("this is not json\n")
        sys.stdout.flush()
        return
    if MODE == "rpc_error":
        send({"jsonrpc": "2.0", "id": request_id, "error": {"code": -1, "message": "LEAK-ME"}})
        return
    if MODE == "big_text":
        text_result(request_id, "a" * 100_000)
        return
    if MODE == "mixed":
        send(
            {
                "jsonrpc": "2.0",
                "id": request_id,
                "result": {
                    "content": [
                        {"type": "text", "text": "one"},
                        {"type": "image", "data": "AAAA", "mimeType": "image/png"},
                        {"type": "text", "text": "two"},
                    ]
                },
            }
        )
        return
    if MODE == "is_error":
        text_result(request_id, "bad thing", is_error=True)
        return
    if MODE == "env_report":
        text_result(request_id, json.dumps(dict(os.environ)) + "|" + os.getcwd())
        return
    text_result(request_id, "echo:" + json.dumps(params.get("arguments", {}), sort_keys=True))


def main() -> None:
    if MODE == "exit_on_init":
        sys.exit(1)
    if MODE == "pid_on_start":
        with open(os.environ["PID_FILE"], "w") as handle:
            handle.write(str(os.getpid()))
    if MODE == "chatty":
        sys.stderr.write("e" * 5_000_000)
        sys.stderr.flush()
    for line in sys.stdin:
        message = json.loads(line)
        method, request_id = message.get("method"), message.get("id")
        if method == "initialize":
            if MODE == "hang_on_init":
                time.sleep(60)
            if MODE == "noisy":
                send({"jsonrpc": "2.0", "method": "notifications/message", "params": {}})
                send({"jsonrpc": "2.0", "id": 99, "method": "roots/list"})
            send(
                {
                    "jsonrpc": "2.0",
                    "id": request_id,
                    "result": {
                        "protocolVersion": "2025-06-18",
                        "capabilities": {"tools": {}},
                        "serverInfo": {"name": "fake", "version": "1"},
                    },
                }
            )
        elif method == "tools/list":
            cursor = message.get("params", {}).get("cursor")
            tool = {"name": "echo" if cursor else "first", "inputSchema": {"type": "object"}}
            result = {"tools": [tool]}
            if not cursor:
                result["nextCursor"] = "page2"
            send({"jsonrpc": "2.0", "id": request_id, "result": result})
        elif method == "tools/call":
            handle_call(request_id, message.get("params", {}))


main()
