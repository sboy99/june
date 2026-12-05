# 07: Generalise the layout contracts and finish the docs

Status: resolved
Blocked by: 03, 04, 05, 06

Implement stories 16, 17 and 18 of `.scratch/ddd-module-layout/spec.md`.

- Fold the per-module "Inside <module>" contracts (and the `2b` added in issue 01) into one numbered family, so `.importlinter` reads as one rule applied to every module.
- Make contract 3 ("Pure domain") list every `domain` package, and contracts 4 and 5 list every `application` and `domain` package; remove entries made redundant.
- Update `docs/ARCHITECTURE.md`: the contracts list ("the five contracts" becomes the real number), the module map for every module, and "Where to add things".
- Update `docs/GLOSSARY.md` if issues 03-06 introduced or renamed a term, and check ADR 0021 still matches the code.
- Check `tests/contract/test_architecture.py` still describes the contracts correctly.

Done when: `make check` passes and the docs match the code.

## Comments

Folded contracts 2 to 2f into one `Inside every module` layers contract using `containers` with optional `(application)`/`(domain)` layers. Contracts 3 to 5 already listed every existing domain/application package (llm has none). Updated ARCHITECTURE.md (contracts, llm note, Where to add things) and ADR 0021; GLOSSARY needed no change. Added a contract test for application importing its adapters.
