# JobRun and RunStore

Status: resolved
Blocked by: none

Spec: ../spec.md (stories 7, 8, 9, 14, 18; decisions: Placement). ADR 0018.

Add `run.py` (`JobRun`, outcome names, retention constant 50), the `RunStore` port (save, update, list recent for a Job, mark leftover running as interrupted, prune and report pruned Session ids) and `adapters/in_memory_runs.py` + `adapters/sqlite_runs.py` (table in `jobs.db`). No reply text in JobRun. Write a RunStore contract suite under tests/contract run against both adapters, modelled on the JobStore contract suite.

Done when: contract suite passes for both adapters, including retention pruning (51st run prunes oldest) and leftover-running recovery; `make check` passes.

## Answer

Implemented on integration/ship-346.
