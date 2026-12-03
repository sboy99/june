# june jobs CLI

Status: resolved
Blocked by: 01

Spec: ../spec.md (story 16; decisions: CLI). ADR 0018.

Add `june jobs add --user U --name N --schedule S (--prompt P | --consolidate)`, `list --user U`, `remove`, `enable`, `disable` in `interfaces/cli.py` (split into modules if near the file limit). Operator-only: no agent tool, no HTTP route. `App` exposes `job_store` (composition root, ADR 0006). Plain `june` unchanged. CLI tests with an in-memory app.

Done when: CLI tests pass; `make check` passes.

## Answer

Implemented on integration/ship-346.
