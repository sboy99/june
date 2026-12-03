# Job kind and validation

Status: resolved
Blocked by: none

Spec: ../spec.md (stories 5, 6; decisions: Placement). ADR 0018.

Add `JobKind` (`prompt`, `consolidate`) to `june.scheduling.job`, a `kind` field on `Job`, and validation: `prompt` needs a non-blank prompt, `consolidate` an empty one; violations raise `DomainError` when the Job is added. Add a `kind` column to the SQLite `jobs` table and carry it through both JobStore adapters. Existing 345 tests and contract suite stay green.

Done when: validation tests and the SQLite kind column test pass; `make check` passes.

## Answer

Implemented on integration/ship-346.
