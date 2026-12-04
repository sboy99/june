# 01: Shared CLI contract: renderer, exit codes, dispatcher

**What to build:** Every `june` command reports failure the same way and exits with a code that says what kind of failure it was. `main` takes injected stdin, stdout and stderr, so the real CLI path can be driven in-process. Bare `june`, `june jobs` and `june scheduler` use the shared renderer and exit-code table from ADR 0019. This is the prefactor for `ask` and `chat`: the entry module becomes a small dispatcher, and error rendering and the exit-code table live in their own module.

**Blocked by:** None (can start immediately).

**Status:** resolved

- [ ] `main(argv, stdin, stdout, stderr)` accepts optional streams that default to the process streams; existing boot behaviour is unchanged when none are given
- [ ] Bare `june` still prints the readiness line and exits 0 with nothing else on stdout
- [ ] An expected failure prints one stderr line `june: error: <message> [<code>]`, with ` (retryable)` appended for a retryable error; whitespace is collapsed and the message is cut at 500 characters
- [ ] One table keyed by `AgentError.code` gives exit codes: runtime failure 1, usage 2, `config_error` and `persona_not_found` 3, `safety_denied` 4, budget 5; a subclass without its own row inherits its nearest ancestor's row
- [ ] An unexpected exception prints `june: internal error: <ExceptionType>` on one line and exits 70, with no traceback unless the log level is `DEBUG`
- [ ] An unknown command or bad argument prints usage and exits 2; `--help` and `--version` exit 0 and the help lists the exit codes
- [ ] `june jobs` and `june scheduler` use the same renderer and table; "no such job" is a `DomainError` and still exits 1; successful `jobs` output is unchanged
- [ ] Missing persona and invalid log level now exit 3 and still print exactly one stderr line containing the path or setting
- [ ] Tests drive `main(argv)` in-process; the existing subprocess boot tests still pass
- [ ] `make check` passes, `june.interfaces` at least 80% covered
