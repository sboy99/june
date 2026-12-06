# 02 Review 1 fixes

Status: open

Fix the three should-fix items decided under "Review 1" in `../spec.md`: (1) document single-link `supersedes` in ADR 0026 and the glossary, and add a test pinning it; (2) document the newest-episode `session_id` rule for distilled facts in the glossary and ADR 0026; (3) make the migration raise `PermanentAdapterError` for non-object `item_json` (null, list), with a test.
