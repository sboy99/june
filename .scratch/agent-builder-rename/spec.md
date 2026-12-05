# Rename composition to agent, build_app to build_agent

Source: user request (no tracker issue). Branch: `factory/agent-builder-rename`.

## Goal
The wiring layer is named after what it builds: an `Agent`, made by `build_agent`. Behavior is unchanged.

## Scope
- `src/june/composition.py` -> `agent.py`, `composition_tooling.py` -> `agent_tooling.py`, `composition_scheduling.py` -> `agent_scheduling.py` (use `git mv`).
- `App` -> `Agent`, `build_app` -> `build_agent`; update every caller in `src/`, `tests/`, `evals/`. Rename test files named after composition (e.g. `test_composition.py` -> `test_agent_builder.py`, `test_mcp_composition.py` -> `test_mcp_agent.py`).
- `.importlinter`: module names in `ignore_imports` and contracts 5.
- Docs: `docs/ARCHITECTURE.md`, `docs/GLOSSARY.md`, `CONTRIBUTING.md`, `AGENTS.md`, `evals/README.md`, `docs/DEPLOY.md` if relevant, and live references in ADRs 0009, 0012, 0014-0017, 0021, 0023 (text only; filenames/paths updated, history kept). The term "composition root" becomes "agent builder" in live docs.
- New ADR 0025 "One agent builder, no DI container" superseding 0006; 0006 gets `Status: superseded by 0025` and is otherwise untouched.

## Non-goals
Behavior change, package split, renaming `AgentLoop`, `AgentError`, `SubAgentRunner`, the Docker `/app` path.

## Acceptance
- `make check` and `make arch` pass.
- `grep -rIE "build_app|composition|\bApp\b" src tests evals docs CONTRIBUTING.md AGENTS.md` has hits only in ADR 0006, ADR 0025 and `.scratch`.
- Tests keep every assertion; only names and imports change.

## Decisions
- Full rename, no package split (user approved).
- One ticket: a rename cannot be verified in slices.
- Classification: needs-human-review (touches ADR and architecture contracts).

## Review 1
Found: no blockers, no should-fix. Nit: ADR 0006 still says "composition root" in its body.
Decided: leave it, ADR history is kept intact and 0025 supersedes it. No code changes.
