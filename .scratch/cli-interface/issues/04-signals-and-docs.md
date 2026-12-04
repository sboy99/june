# 04: Signals and docs wrap-up

**What to build:** `chat` and `ask` stop cleanly and report why when interrupted or terminated, so a supervisor or script can tell the cases apart. The architecture docs and help text describe the finished CLI.

**Blocked by:** 02 (Ask command), 03 (Chat command).

**Status:** resolved

- [ ] Ctrl-C during `ask` cancels the work, runs cleanup (end the Session, bounded wait, stop MCP servers) and exits 130
- [ ] SIGTERM in `ask` or `chat` runs the same cleanup and exits 143
- [ ] A first Ctrl-C during the bounded wait for the Session closer abandons the wait and exits with the code the command would otherwise have used; a timeout or abandon logs a warning only
- [ ] No subprocess started for an MCP server survives any of these paths (checked with the fake MCP server)
- [ ] `docs/ARCHITECTURE.md` describes `chat` and `ask` in the `interfaces` line and the request flow, and links ADR 0019
- [ ] `--help` for each command lists its arguments and the full exit-code table
- [ ] Tests cover cancellation and SIGTERM through `main(argv)` without sleeping on real time
- [ ] `make check` passes
