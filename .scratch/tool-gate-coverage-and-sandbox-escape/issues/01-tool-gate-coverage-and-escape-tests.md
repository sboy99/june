# 01: Implement tool gate coverage and sandbox escape tests

Status: resolved
Blocked by: none

Implement the whole spec at `.scratch/tool-gate-coverage-and-sandbox-escape/spec.md` (SHIP-344).

Done when: `make check` passes and every story is tested (the Phase 5 exit check).

## Comments

Implemented as one marked e2e module, `tests/e2e/test_phase5_exit_check.py` (the Phase 5 exit check; run alone with `pytest tests/e2e/test_phase5_exit_check.py`). A scripted model drives the composed app through `ChatService` and covers all 30 stories: risk table for every registered tool incl. a late MCP tool, unrated name treated as high, main-loop and helper gating with decision logs (no arguments), approver rejects/fails/absent, loop detection, file escapes (dotdot, absolute, symlinks file/dir/dangling, Protected paths via gate and tool), web_fetch private/metadata/redirect cases, sandbox env scrub, timeout, flood, child kill, Docker host isolation and no network (Docker cases skip when Docker or alpine:3 is missing). Escape tables are parametrized (FILE_ESCAPES, FETCH_ESCAPES). Added `pythonpath = ["tests/unit"]` to pytest config so e2e reuses the unit fakes.
No holes found; no source changes. Mutation checks (default risk low, workspace check removed) made the new tests fail. A denied high-risk call logs decision=ask plus a separate approved=false line, not deny. The local sandbox is not isolation (documented), so host-file isolation is asserted on Docker only.
`make check` passes. PR note: Phase 5 exit check = this module.
