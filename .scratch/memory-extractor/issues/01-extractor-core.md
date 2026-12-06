# 01: Memory extractor, wiring, settings and ADR

Status: ready-for-agent
Blocked by: none

Implement the Extractor port, adapters, `MemoryExtractor` use case, `AffectStore` appraisal, settings, `ChatService` background scheduling, agent builder wiring, ADR 0030 and glossary entries from `.scratch/memory-extractor/spec.md` (SHIP-519). Cover every story except the eval cases with tests.

Done when: `make check` passes, stories 1-9 tested with the mock model, ADR and glossary exist.
