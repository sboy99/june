# 01: Persona state block in the prompt

Status: ready-for-agent
Blocked by: none

Implement the whole spec in `.scratch/persona-state-context-builder/spec.md` (SHIP-520): `persona_state.py`, `ContextBuilder.build(persona_state=...)`, `ChatService` wiring, `build_agent` wiring, tests (snapshot x3, budget, red-team, builder, chat failure), glossary entry, ADR 0032.

Done when: all spec tests pass, `make check` and `make arch` pass.
