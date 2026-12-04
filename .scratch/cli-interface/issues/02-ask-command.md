# 02: `june ask`: one-shot request

**What to build:** An operator or script runs `june ask "message"` (or pipes the message in) and gets the agent's reply alone on stdout, with an exit code that tells whether the turn was answered. The request goes through the Chat service, so every Gate applies. The Default user setting arrives with this ticket.

**Blocked by:** 01 (Shared CLI contract).

**Status:** resolved

- [ ] `june ask [--user U] [MESSAGE]` prints the reply followed by a newline on stdout and nothing else; logs and notices go to stderr
- [ ] With no argument the message is read from stdin, at most 64 KiB (named constant); an argument wins over stdin and stdin is not read
- [ ] A blank message, no message on a terminal stdin, or stdin over 64 KiB is a usage error (exit 2) before any app work starts
- [ ] A `JUNE_USER_ID` setting (default `default`) is read only in `config.py`; `--user` overrides it
- [ ] Exit 0 only when the Loop stop is `answered`; `safety_denied` exits 4; `max_steps`, `token_budget`, `time_budget` and `loop_detected` exit 5; `truncated`, `model_error` and anything else exit 1; a non-answered stop prints one error line naming the stop (and the error code when present) and never prints reply text
- [ ] The Session is saved, ended through the Session closer and waited for with a bounded timeout (30 s, named constant); a timeout logs a warning and does not change the exit code
- [ ] MCP servers are started before the turn and stopped on every exit path
- [ ] Tests run through `main(argv)` on the mock model with an in-memory app and assert stdout, stderr, exit code and the stored Session or Episode through public ports
- [ ] `make check` passes
