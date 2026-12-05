# 02: Review 1 fixes

**What to build:** Fix the Review 1 should-fix items in `../spec.md`.

**Blocked by:** 01

**Status:** closed

- [x] Strip C0/C1 control characters (incl. ESC, BEL) from preview, tool name and error code before writing; tested
- [x] A reporter that raises never breaks the loop (guard in the loop, log at DEBUG/WARNING once); tested with a raising reporter
- [x] Preview redacts URL userinfo and `-p <pw>` / `-u user:pw` forms; tested
- [x] Spinner is not drawn when the log level would put JSON lines on the same TTY stderr (INFO or lower); notes still shown; tested
- [x] Chat banner stdout text is byte-identical to main's `Type /exit to leave.` unless stdout is a TTY; tested
- [x] ADR 0024 and spec Decisions updated; `make check` passes
