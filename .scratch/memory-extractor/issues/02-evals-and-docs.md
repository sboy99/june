# 02: Extractor evals and architecture docs

Status: ready-for-agent
Blocked by: 01

Add eval cases (planted facts recalled in a later session, small talk NOOP rate, planted injection) and a median reply latency check to `make eval`; update `docs/ARCHITECTURE.md` memory row and `evals/README.md`. See `.scratch/memory-extractor/spec.md`.

Done when: `make check` passes and `make eval` runs the new cases offline against the mock model without error.
