# 01 Combined recall score, include_superseded, touch

Status: closed
Spec: ../spec.md

Measure the `make bench-recall` baseline on `main` first and record it in the spec. Then: `RecallWeights` + `recall_score` in the domain, settings and `agent.py` wiring, `Recall` scoring + `include_superseded`, `VectorIndex.touch` (port, SQLite adapter, any in-memory/fake adapter, contract tests), `hybrid_search` superseded handling, benchmark covering touch, glossary, ARCHITECTURE, ADR 0028.
Done when the spec acceptance passes and `make check` + `make arch` are green.
