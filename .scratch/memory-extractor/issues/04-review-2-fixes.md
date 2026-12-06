# 04: Review 2 fixes

Status: ready-for-agent
Blocked by: none

Fix should-fix A under "Review 2" in `.scratch/memory-extractor/spec.md`: an extractor candidate whose `profile_key` is allow-listed but matches no recalled Fact may supersede only an active Fact whose `source` is the extractor source; otherwise store it as ADD without the key. Update `test_allow_listed_profile_key_supersedes_without_a_similar_fact` accordingly (do not just delete it) and add a test where a user-sourced `city` Fact stays active. One line in ADR 0030. Done when `make check` passes.
