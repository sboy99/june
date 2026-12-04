# CLI interface (SHIP-347, P6.3)

Status: ready-for-agent
Source: Linear SHIP-347, milestone "Phase 6: Scheduling and interfaces"
Branch: `contactsagarbera/ship-347-p63-cli-interface`
Related: SHIP-346 (adds `june jobs` and `june scheduler` to the same CLI), ADR 0011, ADR 0018

## Problem Statement

june has no way to talk to the agent from a terminal. The only command that exists boots the app and prints a readiness line. An operator cannot chat, cannot ask a single question from a script, and cannot tell why a command failed: every failure is exit code 1 with a message, whether it was a typo, a bad configuration, a safety denial or a model outage.

## Solution

`june chat` is an interactive conversation on one Session. `june ask` sends one message and prints the reply, for scripts and pipes. Both go through the Chat service, so every Gate applies as in any other request. Every failure is turned into one stderr line built from the error taxonomy (`AgentError.code` and message) and a documented exit code that tells a script what kind of failure it was. Bare `june` keeps printing the readiness line, and `june jobs` and `june scheduler` keep working.

## User Stories

1. As an operator, I want `june chat` to open an interactive conversation, so that I can talk to the agent from a terminal.
2. As an operator, I want every message in a `chat` run to land in one Session, so that the agent remembers what I said earlier in the conversation.
3. As an operator, I want `chat` to print a short prompt marker and the reply on stdout, so that I can read the conversation.
4. As an operator, I want `chat` to end cleanly on `/exit`, `/quit`, end of input (Ctrl-D) and Ctrl-C, so that I always have a way out.
5. As an operator, I want a blank line in `chat` ignored, so that pressing Enter by accident does not raise an error.
6. As an operator, I want a Gate-denied or failed turn in `chat` to print one error line and keep the conversation open, so that one bad message does not lose the Session.
7. As an operator, I want `chat` to end the Session through the Chat service on exit and drain background work, so that the transcript becomes an Episode and Consolidation behaves as it does elsewhere.
8. As an operator, I want `june ask "message"` to print only the reply on stdout and exit, so that I can use it in shell pipelines.
9. As a script author, I want `june ask` to read the message from stdin when no argument is given, so that I can pipe text in.
10. As a script author, I want `june ask` with no argument and no stdin input to fail with a usage error, so that it never hangs waiting on a terminal.
11. As a script author, I want `ask` to refuse a blank message with a usage error before any app work starts, so that a mistake costs nothing.
12. As a script author, I want stdout to hold only the reply and stderr to hold only diagnostics, so that I can capture each separately.
13. As an operator, I want `--user` on `chat` and `ask`, defaulting to `JUNE_USER_ID` and then to `default`, so that memory and Sessions are kept per user.
14. As an operator, I want `ask` to save its Session and end it through the Chat service, so that one-shot questions become Episodes like chat Sessions.
15. As a script author, I want exit code 0 only when the turn ended `answered`, so that a script can trust success.
16. As a script author, I want distinct documented exit codes for usage errors, configuration or persona errors, safety denials, budget stops and other runtime failures, so that I can react to each kind.
17. As a script author, I want a turn that stops without an answer (`max_steps`, `token_budget`, `time_budget`, `loop_detected`, `truncated`, `model_error`) to fail with a message naming the stop and a non-zero code, so that an empty reply is never mistaken for success.
18. As an operator, I want every expected failure shown as `june: error: <message>` on one stderr line, with the error code in the message, so that I can search for it and report it.
19. As an operator, I want an unexpected exception shown as a one-line `june: internal error` message with a distinct exit code, never a traceback by default, so that internals do not leak into a terminal.
20. As an operator, I want the full traceback available at `DEBUG` log level, so that I can diagnose an internal error.
21. As an operator, I want a retryable error (`retryable=True`) to say so in its message, so that I know trying again may work.
22. As an operator, I want exit code 130 on Ctrl-C during `ask` and 143 on SIGTERM, with in-flight work cancelled and MCP servers stopped, so that no subprocess is left behind.
23. As an operator, I want the MCP servers started before the first turn and stopped on every exit path of `chat` and `ask`, so that behaviour matches the existing boot and scheduler commands.
24. As an operator, I want `chat` and `ask` to print no readiness line, so that stdout carries only the conversation.
25. As an operator, I want bare `june` to keep printing the readiness line and exiting 0, so that existing health checks and scripts keep working.
26. As an operator, I want `june jobs ...` and `june scheduler` unchanged apart from sharing the same error rendering and exit codes, so that one taxonomy covers the whole CLI.
27. As an operator, I want `june --help` and `june <command> --help` to describe the commands, arguments and exit codes, so that I can learn the CLI without the source.
28. As an operator, I want an unknown command or a bad argument to print usage and exit with the usage code, so that typos are obvious.
29. As an operator, I want `--version` to print the version and exit 0, so that I can report it.
30. As a developer, I want `main(argv)` to accept injected stdin, stdout and stderr streams, so that tests drive the real CLI path without a subprocess.
31. As a developer, I want the error-to-exit-code mapping in one place, so that a new `AgentError` subclass gets a code by adding one row.
32. As an operator, I want `chat` to print a prompt marker only when stdin is a terminal, so that piped input produces clean output.
33. As an operator, I want a one-time hint to type `/exit` when a terminal chat starts, so that I can find the way out.
34. As an operator, I want any line other than `/exit` and `/quit` sent as a normal message, even one starting with `/`, so that there are no hidden commands.
35. As a script author, I want `ask` to read at most 64 KiB from stdin and fail with a usage error beyond that, so that piping a large file cannot exhaust memory.
36. As an operator, I want exit to wait for the Session closer for a bounded time, so that the Episode is not lost but a hung model call cannot hold the terminal.
37. As an operator, I want a first Ctrl-C during that wait to abandon it, so that I am never stuck.
38. As a script author, I want exit code 143 on SIGTERM, so that a supervisor can tell a terminated run from an interrupted one.
39. As an operator, I want leaving `chat` by Ctrl-C at the prompt to exit 0, so that an interactive exit is not reported as a failure.
40. As an operator, I want Ctrl-C during a `chat` turn to cancel only that turn and return to the prompt, so that I can abandon a slow answer without losing the Session.
41. As an operator, I want long or multi-line error messages shown as one line capped at 500 characters, so that a vendor error body cannot flood the terminal.
42. As an operator, I want `june jobs` failures such as "no such job" rendered and coded like every other command, so that the whole CLI behaves consistently.
43. As an operator, I want `--user` to fall back to `JUNE_USER_ID` and then `default`, so that I do not retype my user and my chat memory matches my scheduled Jobs.

## Implementation Decisions

- **Module placement**: all in `june.interfaces` (top layer). The `chat` and `ask` commands and the error rendering go in their own modules beside the existing jobs commands, so `cli.py` stays small and only dispatches. No new dependency on lower layers beyond `ChatService`, `App` and `june.shared` errors.
- **Command shape**: `june` (no args, unchanged), `june chat [--user U]`, `june ask [--user U] [MESSAGE]`, plus the existing `jobs` and `scheduler`. Argument parsing for `chat` and `ask` uses the same parser approach as `jobs`; the top-level dispatcher gains a parser for the command list so `--help` and `--version` work.
- **User id**: an optional `JUNE_USER_ID` setting (default `default`) read only in `config.py`. `--user` overrides it. It is validated like other ids used by the Chat service.
- **Session lifecycle**: `chat` starts one Session through `ChatService.start_session`, calls `chat` per message and uses the returned Session for the next turn. `ask` starts a Session, calls `chat` once and ends it. Both call `end_session` and `drain` before returning, on every exit path including Ctrl-C and errors, so the Session closer runs as for any other interface. The `JobRunner`'s no-closer rule (ADR 0018) does not apply: these are interactive Sessions.
- **Streams**: `main` takes optional `stdin`, `stdout` and `stderr` file-like objects, defaulting to the process streams. Replies and the `chat` prompt marker go to stdout; errors, notices and usage go to stderr. In `ask` stdout is exactly the reply plus a trailing newline.
- **Interactivity**: `chat` reads lines from stdin until `/exit`, `/quit` or EOF. It prints the prompt marker only when stdin is a TTY, so piped input produces clean output. Blocking reads run off the event loop so Ctrl-C and cancellation work.
- **Turn outcome mapping**: `ChatReply.stop == answered` is success. `safety_denied` maps like a `SafetyDenied`. `max_steps`, `token_budget`, `time_budget` and `loop_detected` map to the budget exit code. `truncated` and `model_error`, and any other stop, map to the generic runtime failure. The message names the stop and, when present, the `error_code` from the reply. `ChatReply.reply` is never printed for a non-answered stop.
- **Error taxonomy mapping**: a single table keyed by `AgentError.code` gives the exit code and message prefix. Subclasses without their own row inherit the nearest ancestor's row, so the mapping is total. Codes (settled, ADR 0019): `0` success; `1` runtime failure (adapter, tool, domain, model error, unmapped stop); `2` usage error (argparse); `3` configuration or persona (`config_error`, `persona_not_found`); `4` safety denied; `5` budget exceeded or a budget stop; `70` unexpected internal error; `130` interrupted by Ctrl-C in `ask`; `143` terminated by SIGTERM. `chat` left by `/exit`, `/quit`, end of input or Ctrl-C at the prompt is `0`. These replace today's catch-all `1` for configuration errors; no existing test asserts the value, only non-zero.
- **Rendering**: one stderr line `june: error: <message> [<code>]`; a retryable error appends `(retryable)`. Whitespace in the message is collapsed and the message is cut at 500 characters. `jobs` and `scheduler` use the same renderer; "no such job" becomes a `DomainError` (exit 1). Messages come from the error taxonomy and are never built from raw model, tool or user text beyond what the error already carries, and never include prompts or replies. An unexpected exception renders `june: internal error: <ExceptionType>` and the traceback is logged at `DEBUG` only.
- **Exit wait**: after `end_session`, the command waits for `drain()` bounded by a named timeout (30 s). A first Ctrl-C during the wait abandons it; a timeout or abandon logs a warning and does not change the exit code.
- **Input rules**: `chat` treats only `/exit` and `/quit` as commands; any other line is a message. The prompt marker `you> ` is printed only when stdin is a TTY, and a TTY chat prints a one-time exit hint. `ask` reads at most 64 KiB from stdin (named constant); more is a usage error. No other length cap: Gate 1 and the Budget own content limits. `ask` feeds memory, with no opt-out flag.
- **Signals**: Ctrl-C during `ask` cancels the task, runs cleanup (end Session, bounded drain, stop MCP servers) and exits 130. During a `chat` turn Ctrl-C cancels that turn (nothing partial is saved) and returns to the prompt; Ctrl-C at the prompt leaves `chat` through the same cleanup with exit 0. SIGTERM runs the same cleanup and exits 143.
- **Boot order**: settings, logging, app build and MCP start happen once per command, as today. Startup errors (`ConfigError`, `PersonaNotFound`) use the same rendering and the configuration exit code. Logging stays on stderr, so stdout remains clean (existing behaviour, covered by the DEBUG logging test).
- **Docs**: add glossary entries for the CLI commands, the exit code table and the user id setting; ADR 0019 (already written) records the exit code table and the rule that stdout carries only the conversation; glossary entries Chat command, Ask command and Default user are already added. Update the `interfaces` line in `docs/ARCHITECTURE.md` and its request-flow section. Update the README or help text with the exit code table.

## Testing Decisions

- **One seam**: `main(argv, stdin=..., stdout=..., stderr=...)` in-process, on the mock model, hashing embedder and temp data directory. Tests assert only on stdout, stderr, the exit code and what a later Session or Episode shows through public ports. No test asserts on parser internals or on the mapping table directly.
- **A good test** drives a command the way an operator would and checks observable behaviour: the reply printed, the line on stderr, the code returned, and that stdout is clean.
- **Chat tests**: two messages land in one Session with two Turns; `/exit`, `/quit` and EOF end cleanly with code 0; blank lines are ignored; a Gate-denied message prints an error and the next message still works; the Session is ended and drained on exit; no prompt marker when stdin is not a TTY.
- **Ask tests**: message as an argument and from stdin; reply-only stdout; blank or missing message is a usage error; nothing reads stdin when an argument is given; the Session is saved and ended.
- **Exit-code tests**: one case per row of the table, produced through real behaviour: unknown command (usage), missing persona and invalid setting (configuration), a blocked input (safety), a Budget overrun on the mock model (budget), a failing model adapter (runtime), an injected unexpected exception (internal, with no traceback on stderr and a traceback at `DEBUG`), cancellation (130).
- **Regression tests**: bare `june` still prints the readiness line and exits 0; `jobs` and `scheduler` still run and now use the shared rendering; MCP servers are stopped on every path (use the existing fake MCP server).
- **Prior art**: `tests/e2e/test_cli.py` (subprocess boot and fail-fast checks, kept as smoke tests), `tests/unit/test_cli_jobs.py` (in-process command tests with an in-memory app), `tests/unit/test_scheduler_wiring.py`, and the mock-model chat tests in `tests/e2e/test_chat_on_mock_llm.py`.
- `make check` passes, including `make arch`; `june.interfaces` at least 80% covered.

## Out of Scope

Streaming replies token by token. A rich terminal UI, colour, history or line editing beyond what the standard library gives. Resuming a past Session by id or listing Sessions. Tool approval prompts (an `ask` Gate Decision is still treated as `deny`, ADR 0011). Delivering scheduled-run results to a user. Any HTTP or chat-app interface. Shell completion. Configurable exit codes.

## Further Notes

Linear: SHIP-347. The glossary vocabulary used here: Chat service, Session, Turn, Loop stop, Budget, Gate, Session closer, Episode, Consolidation, Job runner. The exit code table is a public contract once released, in the same spirit as the "codes must not change" rule on `AgentError.code`.
