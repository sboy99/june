# 03: Lay out safety as domain, application and adapters

Status: resolved
Blocked by: 01

Implement the safety part of the spec (stories 1-5, 13, 16-17 for `safety`). Move `policy` and `protected_paths` to `safety/domain/`; move the four gates and `decision.py` (renamed `decide.py`) to `safety/application/`. Keep the types and ports in `ports.py` and the existing `adapters/`. Add an `Inside safety` contract, a pure-domain entry for `safety.domain`, and the source-list entries in contracts 4 and 5. Update `ARCHITECTURE.md` (module map and gate policy section) and `GATE_POLICIES` references.

Read `.scratch/ddd-module-layout/spec.md` first (placement rule, testing decisions, out of scope). One branch and pull request for this issue. Apply the coding standards in `docs/ARCHITECTURE.md` (one concept per file, helpers apart, constants at the top). No behaviour change: existing tests keep their assertions and only change import paths.

Done when: `make check` passes and `make arch` shows the new contracts kept.

## Comments

Branch `ddd/03-safety`. Moved `policy`, `protected_paths` to `safety/domain/`, the four gates and `decide.py` to `safety/application/`; added the `Inside safety` contract and the domain/adapters/source-list entries. `LengthClassifier` stays in `adapters/length.py` because it implements the `Classifier` port; `EndLoopGate` (application) takes its classifier as a required argument and the composition root builds `LengthClassifier` and injects it (fixed in `ddd/08-review-fixes`). Tests unchanged except import paths. `make check` passes.
