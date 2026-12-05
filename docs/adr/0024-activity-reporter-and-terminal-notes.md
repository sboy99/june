# ADR 0024: Activity reporter: live tool-call notes on a terminal stderr

- Status: accepted

## Context
`june chat` and `june ask` showed nothing while the agent worked. An operator could not see which tool was running, how long it took or whether it failed. ADR 0019 reserves stdout for the conversation and stderr for logs and errors, and scripts pipe both, so any live output must not change them.

## Decision
- `observability/activity.py` owns an `ActivityReporter` port with frozen events (`ModelThinking`, `ToolStarted`, `ToolFinished`), a no-op default and the active reporter in a context variable bound by `activity_context`, the same pattern as `Metrics` (ADR 0023). `AgentLoop` reports through `current_activity()` around each model call and tool call, including failed and unknown tools. Sub-agents run in tasks created inside the turn, so their calls show too. No constructor changes.
- `ToolStarted` carries a preview of the call arguments: the first three `key=value` pairs, whitespace collapsed, passed through the existing redaction plus preview-only masking of URL userinfo, `-p <password>` and `-u user:password`, cut at 60 characters. `ToolFinished` carries the outcome, the duration and the `AgentError.code` when there is one. Tool output never reaches the reporter. Logs still carry size and hash only; the preview is for the operator who typed the request and sits on their own terminal.
- `interfaces/cli/activity.py` renders the events (`● tool  args  ✓ 12 ms`, `✗ <code>` on failure, and a spinner while the model runs) on stderr, in plain ANSI. A reporter exists only when `stderr.isatty()`. `NO_COLOR` or `TERM=dumb` turns colour off, not the notes. Control characters (C0/C1, including ESC and BEL) are stripped from the tool name, preview and error code before writing, so a tool or server cannot inject terminal escapes. The spinner is not drawn when INFO logs are enabled, because JSON log lines share the same terminal stderr; notes still show.
- `ask` and `chat` bind the reporter per turn and stop it when the turn ends, so Ctrl-C leaves the cursor on a clean line. `chat` styles its banner and prompt only on a terminal; stdout stays `Type /exit to leave.` unless stdout is a terminal.
- A reporter that raises never breaks the loop: the loop catches it, logs once and goes on.
- Stdout content, stderr error lines and exit codes are unchanged. Piped or redirected output is byte-identical to before.

## Consequences
- Operators see what the agent is doing; scripts see nothing new.
- Redaction of the preview is pattern- and key-based, so a secret in a plain value with a harmless key name can still be shown on the operator's own terminal.
- Context variables are implicit: a reader must know that reporting works through them.
- Other interfaces can bind their own reporter without touching the loop.

## Alternatives considered
- Pass a reporter into `AgentLoop`: rejected, it touches every constructor and test (see ADR 0023).
- `rich` or another terminal library: rejected, plain ANSI is enough and adds no dependency.
- Notes on stdout: rejected, it breaks ADR 0019.
- Show notes on any stderr: rejected, it would put escape codes in redirected files.
