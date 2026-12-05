# 05: Lay out scheduling as domain, application and adapters

Status: ready-for-agent
Blocked by: 01

Implement the scheduling part of the spec (stories 1-5, 15, 16-17 for `scheduling`). Move `job`, `schedule`, `run` and `scheduler_config` to `scheduling/domain/` (check each is pure); move `tick` and `runner` to `scheduling/application/`. Keep `ports.py` and `adapters/`. The layers contract has `ignore_imports` entries naming `june.scheduling` modules; keep them valid. Add an `Inside scheduling` contract and the source-list entries. Update `ARCHITECTURE.md`.

Read `.scratch/ddd-module-layout/spec.md` first (placement rule, testing decisions, out of scope). One branch and pull request for this issue. Apply the coding standards in `docs/ARCHITECTURE.md` (one concept per file, helpers apart, constants at the top). No behaviour change: existing tests keep their assertions and only change import paths.

Done when: `make check` passes and `make arch` shows the new contracts kept.

## Comments
