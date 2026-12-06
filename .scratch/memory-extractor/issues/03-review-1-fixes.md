# 03: Review 1 fixes

Status: ready-for-agent
Blocked by: none

Fix the four should-fix items under "Review 1" in `.scratch/memory-extractor/spec.md`:
1. Skip extraction wiring when the extractor provider is `none`; do the similar lookup once per turn (outside the retry loop) and without touching `last_accessed` (use a non-touching search).
2. Restrict extractor `profile_key` supersede: only when the key matches a similar Fact recalled for this exchange, or the key is allow-listed; otherwise treat as ADD. Sanitize the key. Note it in ADR 0030.
3. Add tests sending injected text through UPDATE and SUPERSEDE (denied, old Fact stays active).
4. Prune `TurnExtraction` per-user locks when idle and bound queued tasks per user (drop the oldest beyond a named constant, logged).

Also add one-line ADR 0030 notes for the nits (replace path skips threshold; raw exchange goes to the extractor endpoint). Done when `make check` passes.
