# 06: Lay out conversation and llm

Status: resolved
Blocked by: 01

Implement the conversation and llm part of the spec (stories 1-5, 16-17). Read `conversation/session.py` and place it in `domain` (pure) or `application` (I/O or orchestration). `llm` is expected to be `ports.py` and `adapters/` only; create no empty folders. Add the matching contracts (`Inside conversation`, `Inside llm` only where more than one layer exists) and source-list entries. Update `ARCHITECTURE.md`.

Read `.scratch/ddd-module-layout/spec.md` first (placement rule, testing decisions, out of scope). One branch and pull request for this issue. Apply the coding standards in `docs/ARCHITECTURE.md` (one concept per file, helpers apart, constants at the top). No behaviour change: existing tests keep their assertions and only change import paths.

Done when: `make check` passes and `make arch` shows the new contracts kept.

## Comments

Resolved on branch `ddd/06-conversation-llm`: `conversation/session.py` is pure, so it moved to `conversation/domain/session.py`. Added `Inside conversation` (contract 2e) and listed `conversation.domain`/`conversation.adapters` in the pure-domain, adapters-private and vendor contracts. `llm` is already `ports.py` plus `adapters/`, so no change and no `Inside llm` contract. ARCHITECTURE.md updated. `make check` passes.
