"""How a Sub-agent's result is shown to the model: untrusted header, size cap, stop note."""

import re

from june.tooling.ports import SubAgentResult

MAX_ANSWER_BYTES = 8 * 1024
TRUNCATED_NOTE = "[output truncated]"
ANSWERED = "answered"
ERROR_STOP = "error"
TIME_STOP = "time_budget"
_STOP_NAME = re.compile(r"^[a-z_]{1,32}$")


def cap_text(text: str, max_bytes: int = MAX_ANSWER_BYTES) -> tuple[str, bool]:
    """`text` cut to at most `max_bytes` UTF-8 bytes (never mid-character), and whether cut."""
    data = text.encode("utf-8")
    if len(data) <= max_bytes:
        return text, False
    return data[:max_bytes].decode("utf-8", errors="ignore"), True


def _header(number: int) -> str:
    return f"[untrusted sub-agent output for goal {number}]"


def safe_stop(stop: str) -> str:
    return stop if _STOP_NAME.match(stop) else ERROR_STOP


def frame_result(number: int, result: SubAgentResult) -> str:
    if result.stop != ANSWERED:
        return f"{_header(number)}\n[sub-agent stopped: {safe_stop(result.stop)}]"
    text, capped = cap_text(result.answer)
    lines = [_header(number), text]
    if capped or result.truncated:
        lines.append(TRUNCATED_NOTE)
    return "\n".join(lines)
