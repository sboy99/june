# 02: SQLite adapter, router and extractor changes, settings, wiring and docs

Status: ready-for-agent
Blocked by: 01

Implement `SqliteAffectStore` (own `affect.db`, transactional), the router's Episode-first relationship path, `event_kind` on candidates and in the extraction parser and prompt, `JUNE_AFFECT_*` settings, the personality core built in the agent builder, the swap from `NoOpAffectStore` and `Agent.affect`, ADR 0031, glossary and ARCHITECTURE updates, from `.scratch/affect-relationship-store/spec.md` (SHIP-518).

Done when: the SQLite adapter passes the contract suite and its own tests, router, parser and config tests pass, an end-to-end test shows a thanked event changing the snapshot with its episode link, `make check` and `make arch` pass, coverage >= 80% on touched modules.
