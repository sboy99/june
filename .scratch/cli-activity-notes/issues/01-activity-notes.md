# 01: Live tool-call notes, spinner and styled chat

**What to build:** Everything in `../spec.md`: the `observability/activity.py` reporter port and context variable, loop emission around model and tool calls, the `interfaces/cli/activity.py` terminal renderer wired into `ask` and `chat`, the chat banner and prompt styling, ADR 0024, glossary entry and docs. Non-TTY output stays byte-identical.

**Blocked by:** None.

**Status:** closed

- [x] Reporter port, no-op default and `activity_context` in `observability`, exported
- [x] Loop emits model and tool events, incl. error and unknown-tool paths; preview redacted and cut at 60 chars
- [x] Notes and spinner only on a TTY stderr; `NO_COLOR` and `TERM=dumb` disable colour
- [x] Piped/non-TTY ask and chat output byte-identical to before (tested)
- [x] Ctrl-C mid-turn leaves a clean line
- [x] ADR 0024, glossary, ARCHITECTURE updated
- [x] `make check` passes
