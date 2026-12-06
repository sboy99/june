# 02: Review 1 fixes

Status: ready-for-agent
Blocked by: none

Fix the four should-fix findings in "Review 1" of `.scratch/persona-state-context-builder/spec.md` (SHIP-520):

1. Test `set(_KIND_PHRASES) == set(EventKind)`; make `_cause_line` fall back to `kind.value` so an unmapped kind never raises.
2. `ChatService._persona_state`: wrap the whole body (fetch, build, render) in `try/except Exception` (log type, omit block, never fail the turn). Wrap `_cause_summaries` separately so a failed lookup degrades to kind-phrase-only causes. Tests: index failure keeps snapshot words; a non-`AgentError` from the snapshot omits the block and the turn succeeds.
3. Make two 80-char summaries fit in 600 chars for every `EventKind` (shorten `CAUSES_NOTE` and/or lower `MAX_SUMMARY_CHARS`, including neutralise expansion). Keep the drop-summaries fallback. Test over all kinds with worst-case version and baseline words.
4. Fetch a wider history window (e.g. `CAUSE_LIMIT * 3`), filter to mood-moving events, then take 2. Test where the latest event is a no-op and older ones move mood.

Done when: each has a test that fails without the fix, `make check` and `make arch` pass. Commit as `fix: ... (SHIP-520)`; set this ticket Status: closed.
