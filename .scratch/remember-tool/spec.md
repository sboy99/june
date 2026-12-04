# Remember tool

Status: ready-for-agent
Source: bug found while using `june chat`: "save my name as Shadow for future session" was not saved. No Linear issue yet.
Branch: `fix/001`

## Problem Statement

A user tells the agent to remember something ("save my name as Shadow for future sessions") and the agent answers that it has no memory system. The memory system exists and works, but the model has no way to write to it during a turn. The registered Tools are `read_file`, `write_file`, `web_fetch`, `run_command` and `delegate`; none stores a Fact. Memory is written only when a Session ends (Session closer, then Consolidation), and the shipped summarizer proposes no Facts, so the profile section of the prompt stays empty. The agent also falls back to `write_file`, looking for a profile file in the Workspace.

## Solution

Give the model one new Tool, `remember`, that stores a Fact immediately for the current user. A Fact saved this way is recalled in later Sessions through the existing context path (profile Facts and Recalled memories). The Tool's own description tells the model when to call it, what a Profile key does and that secrets are never stored, so the Persona stays as it is.

## User Stories

1. As a user, I want to say "remember that my name is Shadow" and have it saved in the same turn, so that I do not depend on how a Session ends.
2. As a user, I want the agent to greet me by name in a new Session, so that I do not repeat myself.
3. As a user, I want a later "my name is now Sam" to replace the earlier name, so that the agent never holds two conflicting names.
4. As a user, I want the agent to save lasting personal facts (timezone, preferences) when I state them, so that I do not have to say "remember".
5. As a user, I want the agent to say plainly what it saved, so that I can correct a wrong note.
6. As a user, I want the agent to refuse to store a password or API key, so that secrets never land in memory.
7. As a user, I want the agent to tell me when a save was denied, so that I know it was not remembered.
8. As a user, I want saving the same fact twice to create no duplicate, so that memory stays tidy.
9. As the model, I want a tool whose description says when to use it, so that I pick it for "save/remember/note" requests without a Persona instruction.
10. As the model, I want to set a Profile key for single-valued attributes (`name`, `timezone`), so that new values supersede old ones.
11. As the model, I want to omit the Profile key for free-form facts, so that they accumulate instead of replacing each other.
12. As the model, I want a clear tool error for empty or missing `text`, so that I can retry correctly.
13. As the model, I want a clear tool error when the Memory-write gate denies the text, so that I can tell the user and not retry blindly.
14. As an operator, I want `remember` rated Risk `low`, so that saving a name does not trigger an approval prompt.
15. As an operator, I want the Memory-write gate to still apply, so that the Tool cannot bypass secret and protected-path checks.
16. As an operator, I want Sub-agents unable to call `remember` by default, so that a helper cannot write memory.
17. As an operator, I want Facts saved by the Tool marked with a distinct source, so that I can tell agent saves from consolidation.
18. As an operator, I want Scheduled runs to be able to use the Tool like the main loop, so that behaviour is the same on every path.
19. As a maintainer, I want the Tool to reuse `RememberFact`, so that dedupe, supersede and the gate live in one place.
20. As a maintainer, I want `tooling` not to import `memory`, so that `make arch` keeps passing.
21. As a maintainer, I want `SOUL.md` unchanged and under 200 words, so that the Persona stays minimal.
22. As a maintainer, I want the new term in `GLOSSARY.md`, so that docs and code use one name.

## Implementation Decisions

- One new Tool, `remember`, with arguments `text` (required, non-empty string) and `profile_key` (optional string). It returns a short confirmation of what was stored.
- Risk level `low`. It is not a write Tool for the Tool gate's protected-path rules; the Memory-write gate guards the text.
- `tooling` and `memory` are independent layers, so the Tool depends on a small port defined in `tooling`, filled by the composition root with a function that calls `RememberFact` (the same pattern as `SubAgentRunner`, ADR 0009 and ADR 0016). No new ADR.
- The composition root builds the Tool from the shared `RememberFact`, the configured user id and the source `agent`, and registers it with the built-in Tools so the gate rates it and every loop (main and Scheduled) sees it.
- `remember` is not in the default Sub-agent allowlist and is not added to it. Sub-agent Tools stay an explicit allowlist.
- A Memory-write denial or an invalid argument surfaces as a Tool error result the model can read; the turn continues and is not ended as `safety_denied`.
- The Tool description is self-explanatory and short (2 to 3 sentences): call it when the user asks to save, note or remember something, or states a lasting personal fact; set `profile_key` for single-valued attributes so the new value replaces the old; never store secrets.
- Dedupe and supersede come from `RememberFact` unchanged. Recall and the context builder are unchanged.
- `persona/SOUL.md` is not changed (165 words, limit 200).
- `docs/GLOSSARY.md` gets a `Remember tool` entry (owner: tooling) in the same change; `docs/ARCHITECTURE.md` gets it in the `tooling` bullet.
- `forget` and `recall` Tools are not added (see Out of Scope).

## Testing Decisions

- A good test drives behaviour through the public path (`build_app`, `chat_service`, scripted `MockChatModel`) and asserts what the model sees and what the next Session recalls, never internal calls.
- One seam: `build_app` through `chat_service` with a scripted `MockChatModel`. Prior art: `tests/e2e/test_chat_on_mock_llm.py` (the `app` fixture and `last_system_text`).
- Cases:
  1. The model calls `remember(text, profile_key="name")`; in a fresh Session for the same user the system message holds the Fact.
  2. A second call with the same Profile key replaces the first; only the new value is recalled.
  3. Secret-shaped text is denied by the Memory-write gate, nothing is stored, and the model gets a Tool error result.
  4. Empty or missing `text` returns a Tool error, not a crash.
  5. The registry exposes `remember` at Risk `low`, and its description mentions when to call it, `profile_key` and secrets.
  6. A Sub-agent built from the default allowlist cannot call `remember`.
- `make check` and `make arch` pass.

## Out of Scope

- A `forget` Tool: recalled memories reach the model without ids, so identifying one to delete needs its own design.
- A `recall` Tool: automatic recall already injects profile Facts and the top Recalled memories.
- Changes to `persona/SOUL.md`.
- Why Consolidation stored no Facts from the 9 pending Episodes (summarizer proposes none, or Sessions never close). Track as a separate issue.
- Skill management (`manage_skill` is named in the gate sets but no such Tool is registered).

## Further Notes

- Evidence: `data/memory.db` holds only `episode` rows, no `fact` rows.
- The `remember` description is the only instruction the model gets, so wording matters; keep it under about 60 words.
- Linear: no matching issue exists. Create one, or give its id, so the status can move to In Progress as `AGENTS.md` requires.
