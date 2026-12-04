# 03: `june chat`: interactive conversation

**What to build:** An operator runs `june chat` and talks to the agent over many turns on one Session. A failed or denied turn shows one error and the conversation continues. Leaving ends the Session through the Session closer, as `ask` does.

**Blocked by:** 02 (Ask command), for the shared Session-end and bounded-wait behaviour and the Default user.

**Status:** resolved

- [ ] `june chat [--user U]` starts one Session and sends each line as a request; later turns see earlier ones, and the Session holds one Turn per answered message
- [ ] `/exit`, `/quit` and end of input leave with exit 0; a blank line is ignored; any other line, including one starting with `/`, is sent as a message
- [ ] The `you> ` prompt marker and a one-time hint to type `/exit` are printed only when stdin reports a terminal; piped input prints only replies on stdout
- [ ] A denied or failed turn prints one error line on stderr with the code, the conversation stays open and the next message works
- [ ] Ctrl-C during a turn cancels only that turn (nothing partial is saved) and returns to the prompt; Ctrl-C at the prompt leaves through normal cleanup with exit 0
- [ ] On leaving, the Session is ended through the Session closer and waited for with the same bounded timeout; MCP servers are stopped on every exit path
- [ ] Tests run through `main(argv)` with fake stdin streams (terminal and non-terminal) on the mock model
- [ ] `make check` passes
