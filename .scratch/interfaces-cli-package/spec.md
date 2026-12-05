# Group CLI code in `interfaces/cli/` (SHIP-514)

Status: ready-for-agent
Source: Linear SHIP-514. Refactor request: "Move all existing CLI files into a single CLI folder. Structure the directory so that future interfaces, such as an HTTP API, can be placed in their own nested folders."
Branch: `contactsagarbera/ship-514-group-cli-code-in-interfacescli-so`
Related: ADR 0019 (CLI contract, behavior only), SHIP-348 (HTTP API, cancelled; the layout must still fit it)

## Problem Statement

The CLI is seven flat files in `src/june/interfaces/`: `cli.py`, `cli_ask.py`, `cli_chat.py`, `cli_errors.py`, `cli_jobs.py`, `cli_session.py`, `cli_signals.py`. The `cli_` prefix is the only thing grouping them. A second interface, such as an HTTP API, would land beside them as more flat files, and nothing says which files belong to which interface.

## Solution

Move the CLI into a package, `src/june/interfaces/cli/`, and drop the redundant `cli_` prefix. Each future interface gets its own folder beside it (`interfaces/<name>/`) with its own entry point. This is a pure refactor: same commands, same exit codes, same streams, same console entry point `june.interfaces.cli:main`.

```
src/june/interfaces/
  __init__.py          # docstring only
  cli/
    __init__.py        # re-exports main
    main.py            # was cli.py
    ask.py  chat.py  jobs.py  errors.py  session.py  signals.py
```

## User Stories

1. As a maintainer, I want all CLI code in one folder, so that I find it without scanning flat files.
2. As a maintainer, I want file names without a `cli_` prefix inside `cli/`, so that names are not repeated by their folder.
3. As a maintainer, I want a documented `interfaces/<name>/` convention, so that an HTTP API has an obvious home.
4. As an operator, I want `june`, `june chat`, `june ask`, `june jobs` and `june scheduler` to behave exactly as before, so that scripts keep working.
5. As an operator, I want `python -m june` and the `june` console script to keep working, so that nothing about how I start it changes.
6. As a maintainer, I want `make arch` to keep passing, so that the layer contracts still hold after the move.
7. As a maintainer, I want git history to follow the moved files, so that `git log --follow` and blame still work.
8. As a maintainer, I want the decision recorded in an ADR, so that the next interface follows the same layout.

## Implementation Decisions

- Folder is lowercase `cli/` (Python package convention; every other package here is lowercase). "CLI" stays the prose name.
- Moves use `git mv`: `cli.py` to `cli/main.py`; `cli_<x>.py` to `cli/<x>.py` for `ask`, `chat`, `errors`, `jobs`, `session`, `signals`.
- `cli/__init__.py` re-exports `main`, so `june.interfaces.cli:main` in `pyproject.toml` and `from june.interfaces.cli import main` in `__main__.py` keep working unchanged.
- Clean move: no shims at the old module paths. Every importer is updated in the same change.
- Everything stays inside `cli/`, including `errors` (exit-code table, a CLI concept per ADR 0019), `session` and `signals`. Nothing is hoisted to `interfaces/` until a second interface needs it.
- No empty `interfaces/http/` placeholder. The convention is documented instead.
- `.importlinter` contract 1 ignore line becomes `june.interfaces.cli.jobs -> june.scheduling`. Contracts 4 and 5 list `june.interfaces` as a whole and need no change.
- Tests stay flat in `tests/unit/test_cli_*.py`; only their imports change.
- Test patches: tests do `from june.interfaces import cli` and likely monkeypatch names such as `cli.build_app`. After the move `cli` is the package, so each patch must target `june.interfaces.cli.main` (the module where the name is looked up). Otherwise the patch silently hits the wrong module.
- Docs: `docs/ARCHITECTURE.md` module map and the `interfaces/<name>/` convention; `docs/GLOSSARY.md` only if a term points at a file path; new ADR `docs/adr/0022-interfaces-one-package-per-interface.md`. ADR 0019 is not edited (it describes behavior, not paths).

## Testing Decisions

- This is a refactor: the existing CLI tests are the safety net and must pass unchanged in behavior. A good check drives the public entry point, not module internals.
- No new behavior tests. Add one small test only if a gap appears: `june.interfaces.cli.main` is importable and equals `june.interfaces.cli.main.main` (guards the re-export).
- Verification: `make check` (includes `make arch`), then `python -m june --help`, `python -m june ask --help` and `python -m june chat --help`.
- Confirm the old flat modules are gone: `rg "interfaces\.cli_|interfaces import cli_"` finds nothing.

## Out of Scope

- Any HTTP interface, including an empty `interfaces/http/` folder (SHIP-348 is cancelled).
- Moving tests into `tests/unit/interfaces/cli/`.
- Hoisting shared code (errors, sessions, signals) out of `cli/`.
- Changes to CLI behavior, flags, exit codes or output.
- The 8 uncommitted files on `main` (memory, persona, tests). They stay untouched and uncommitted.

## Further Notes

- Do the work on a fresh branch off `main` using the Linear branch name above.
- Update SHIP-514 to In Progress after this spec is written, and to In Review after the commit or PR (`AGENTS.md`).

Note: ADR numbers 0020 and 0021 were already taken, so this ADR is 0022.
