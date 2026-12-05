# CLI activity notes: live tool-call notes, a spinner and a styled chat

Status: ready-for-agent
Source: user request via /factory: "make the cli more cool as pi agents, simple and cool, with note like its using tool call and all."
Branch: `factory/cli-activity-notes`
Related: ADR 0019 (CLI streams and exit codes), ADR 0023 (context-variable delivery), ADR 0007 (observability layer)

## Problem Statement

`june chat` and `june ask` show nothing while the agent works. The operator waits at a blank line, then gets a reply. They cannot see that the agent is calling `read_file` or `run_command`, how long it took, or whether it failed.

## Solution

Show a short live note for each tool call, plus a "thinking" spinner while the model runs, on stderr and only when stderr is a terminal. `chat` also gets a styled banner and prompt. Plain ANSI, no new dependency, `NO_COLOR` honored.

```
you> what is in README.md?
⠹ thinking…
● read_file  path=README.md  ✓ 12 ms
● web_fetch  url=https://example.com  ✗ safety_denied
june> The README says …
```

Events travel from the agent loop to the CLI renderer through an activity reporter held in a context variable (default no-op), the same pattern as `Metrics` (ADR 0023). Sub-agent tool calls inherit it and show too.

## User Stories

1. As an operator in a terminal, I see `● <tool> <short args> ✓/✗ <duration>` for every tool call, so I know what the agent is doing.
2. As an operator, I see a spinner while the model is thinking, so the CLI never looks frozen.
3. As an operator, a failed tool call shows ✗ and its error code.
4. As a script author, `june ask ... | cat` and `2>file` output is byte-identical to today: no notes, no spinner, no escape codes.
5. As an operator with `NO_COLOR` set, I get the same notes with no colour codes.
6. As an operator, `chat` shows a styled banner and prompt instead of the bare `Type /exit to leave.` line.
7. As a maintainer, the loop emits events through a port and knows nothing about the terminal.

## Implementation Decisions

- New `observability/activity.py`: frozen event records (`ModelThinking` start/finish, `ToolStarted(tool, preview)`, `ToolFinished(tool, outcome, seconds, error_code)`), an `ActivityReporter` Protocol, a no-op default, `current_activity()` and an `activity_context(reporter)` context manager. Exported from `observability`.
- `AgentLoop` emits through `current_activity()` around the model call and each tool call (`_traced_call`, `_traced_run`). No constructor change. The `preview` is built from the call arguments: first few `key=value` pairs, values collapsed to one line, cut at 60 characters, passed through the existing redaction. Raw arguments never reach the reporter. A tool that raises still emits `ToolFinished` with outcome `error` (and its `AgentError.code`).
- New `interfaces/cli/activity.py`: `TerminalReporter(stream, color)` renders the notes and the spinner (an asyncio task writing a frame and `\r`, cancelled and the line cleared on the next event). `terminal_activity(stderr, environ)` returns the reporter only when `stderr.isatty()`, else None. Colour is off when `NO_COLOR` is set or `TERM=dumb`.
- `ask.py` and `chat.py` wrap each turn in `activity_context(...)` when a reporter exists. Notes go to stderr only; stdout, error lines and exit codes are unchanged (ADR 0019).
- Chat banner and prompt: a coloured `you>` prompt and a one-line banner on stdout only when stdin is a TTY (stdout is the conversation channel, so the banner is already interactive-only today; keep it so). Piped chat output is byte-identical.
- Ctrl-C during a turn must stop the spinner and leave the cursor on a clean line.
- Docs: new ADR 0024 (activity reporter, stderr-TTY-only notes, argument preview and redaction); `docs/ARCHITECTURE.md` interfaces and observability lines; `docs/GLOSSARY.md` entry **Activity reporter**; README CLI section if it describes chat output.

## Testing Decisions

- Test behavior at the edges: loop emits start/finish events in order for ok, tool error and unknown tool (using a recording reporter); preview truncation and redaction; `TerminalReporter` output against a fake TTY stream with and without colour; `terminal_activity` returns None for non-TTY and honors `NO_COLOR`; end-to-end `main(["ask", ...])` with a non-TTY stderr produces exactly today's stderr and stdout, and with a TTY stderr shows the notes.
- Existing CLI and loop tests pass unchanged.
- `make check` (includes `make arch`) is green. The spinner uses an injectable sleep or is exercised by event order, not wall-clock timing.

## Out of Scope

- Streaming the reply token by token.
- `rich`, panels, markdown rendering, a `--json` mode, a `--quiet`/`--verbose` flag.
- Notes for `jobs` and `scheduler`.
- Any change to stdout content, stderr error lines or exit codes.

## Decisions

- Notes on stderr, TTY only; chat and ask both; plain ANSI (user, Phase 1).
- Argument preview is shown (redacted, 60 chars) because it makes the note useful; logs still carry size and hash only. The terminal belongs to the operator who typed the request.
- One ticket: the event port, loop emission and renderer cannot be verified alone.
- `ModelThinking` is one event type with an `active` flag (start/finish), emitted per model attempt, so retries re-show the spinner.
- Unknown tool: `ToolFinished` with `error_code="unknown_tool"`; an unexpected non-`AgentError` exception: `"unexpected_error"`.
- Preview is the first 3 pairs joined by one space and cut at 60 characters with an ellipsis; it reuses `redact_value`.
- `TerminalReporter` writes a note on `ToolFinished` (using the preview stored at `ToolStarted`, in a stack so Sub-agent calls nest). `activity_scope` always calls `stop()` so the line is cleared on Ctrl-C or error.
- Colour needs a TTY, no `NO_COLOR` and `TERM` not `dumb`; the same helper (`interfaces/cli/style.py`) colours the chat banner and prompt on stdout.
- `ask` and `chat` read `os.environ` directly for colour and TTY decisions; tests inject stream fakes.
- The chat banner replaces the bare hint line: `june  Type /exit to leave.`

## Review 1

Found: no blockers. Should-fix: (1) control/escape characters in the preview, tool name and error code reach the TTY; (2) a raising reporter breaks the loop; (3) URL userinfo and `-p <pw>` not redacted in the preview; (4) INFO JSON logs collide with the spinner on a TTY; (5) the chat banner text changed on stdout when only stdin is a TTY, against the "stdout unchanged" non-goal. Nits (no ticket): unawaited cancelled spinner task, no test for `stop()` under Ctrl-C, nested-value repr noise.

Decided: fix 1-5 in ticket 02. For 3, redact URL userinfo in the preview and show only keys and sizes for `run_command` `command` values is too lossy, so add a userinfo pattern and a `-p`/`-u` flag pattern to the preview redaction. For 4, clear the spinner line before any other write to stderr is not possible from the reporter, so the reporter is disabled for the spinner (notes only) when the log level is INFO or lower. For 5, restore the old banner text on stdout (`Type /exit to leave.`) and style it only when stdout is a TTY.

## Review 1 fix decisions
- Control characters are stripped in `TerminalReporter` (tool, preview, error code) by `strip_controls` in `style.py`, so any reporter input is safe, not just the loop's.
- Loop guards each report in `AgentLoop._report`: catches `Exception`, logs one WARNING per loop instance (details at DEBUG), then ignores later failures.
- Preview masking patterns live in `observability/activity.py` (not global redaction): URL userinfo, `-p <x>`, `-u user:pw`. `-p` also masks harmless uses like `mkdir -p dir`; accepted as safer.
- `activity_scope(stderr, environ)` now builds the reporter and passes `spinner=not info_logs_enabled()` (june logger enabled for INFO).
- Chat banner: plain `Type /exit to leave.` unless stdout is a TTY, then styled `june  Type ...`.

## Review 2

Found: no blockers, no code should-fix. One doc should-fix: README promised the spinner without saying it needs `JUNE_LOG_LEVEL=WARNING` or higher (default is INFO). Decided: fix the README sentence (done, no ticket: one line). The spinner being effectively opt-in at the default log level is accepted. Nits left as is: `-p` false positive and gaps (`-pSECRET`, `--password foo`), bidi overrides not stripped, `tool_preview` computed outside the guard, unawaited cancelled spinner task.
