# ADR 0019: CLI contract: exit codes and a stdout that holds only the conversation

- Status: accepted

## Context
`june chat` and `june ask` are the first interfaces scripts can call. Until now every CLI failure was exit code 1 with a message, whether it was a typo, a bad configuration, a safety denial or a model outage. Once scripts branch on exit codes or parse stdout, changing either breaks them, so both are decided before release.

## Decision
- **Streams**: stdout carries only the conversation (the reply, and in an interactive `chat` the prompt marker). Logs, errors, notices and usage go to stderr.
- **Error line**: every expected failure is one stderr line `june: error: <message> [<code>]`, with ` (retryable)` appended when the error is retryable. The message has whitespace collapsed and is cut at 500 characters. An unexpected exception is `june: internal error: <ExceptionType>` with the traceback logged at `DEBUG` only.
- **Exit codes**, one table keyed by `AgentError.code`, with a subclass inheriting its nearest ancestor's row:

  | Code | Meaning |
  |------|---------|
  | 0 | success (for a turn: Loop stop `answered`) |
  | 1 | runtime failure: adapter, tool or domain error, `model_error`, `truncated`, any other stop |
  | 2 | usage error |
  | 3 | configuration or persona (`config_error`, `persona_not_found`) |
  | 4 | safety denied |
  | 5 | budget: `budget_exceeded` or a `max_steps`, `token_budget`, `time_budget` or `loop_detected` stop |
  | 70 | unexpected internal error |
  | 130 | interrupted by Ctrl-C (`ask`, or `chat` outside the prompt and turn loop, e.g. at startup) |
  | 143 | terminated by SIGTERM (`ask`, `chat`, `scheduler`), also while waiting for the Session closer |

- **Sharing**: `chat`, `ask`, `jobs` and `scheduler` use the same renderer and table.
- **Interactive exit**: leaving `chat` by `/exit`, `/quit`, end of input or Ctrl-C at the prompt is `0`. Ctrl-C during a `chat` turn cancels only that turn; Ctrl-C while waiting for the Session closer abandons the wait and keeps the command's own code.
- **Exit work**: both commands end the Session through the Session closer and wait for it (bounded by a timeout) before returning, then stop MCP servers.

## Consequences
Scripts can tell usage, configuration, safety and budget failures from the rest, and can capture a reply without filtering. The table is a public contract like `AgentError.code`: rows are added, never renumbered. Configuration errors move from 1 to 3.

## Alternatives considered
- sysexits numbering (64, 78): no one depends on it, and it separates fewer of the failures that matter here.
- Exit 0 when a turn stops without an answer: a script would mistake an empty reply for success.
- A `--json` output mode: not needed yet; adding it later does not break this contract.
