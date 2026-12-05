# ADR 0022: One package per interface under `interfaces/`

- Status: accepted

## Context
The CLI was seven flat files in `src/june/interfaces/` (`cli.py`, `cli_ask.py`, `cli_chat.py`, `cli_errors.py`, `cli_jobs.py`, `cli_session.py`, `cli_signals.py`). The `cli_` prefix was the only thing grouping them. A second interface, such as an HTTP API, would have landed beside them as more flat files with nothing saying which belong to which interface.

## Decision
Each interface is its own lowercase package, `interfaces/<name>/`, with its own entry point. The CLI is `interfaces/cli/`; its files drop the `cli_` prefix (`main.py`, `ask.py`, `chat.py`, `jobs.py`, `errors.py`, `session.py`, `signals.py`) and `cli/__init__.py` re-exports `main`, so `june.interfaces.cli:main` is unchanged. Code shared by interfaces stays inside the interface that owns it until a second interface needs it; only then is it hoisted to `interfaces/`.

ADR 0019 (CLI behavior, exit codes, streams) is unaffected: it describes behavior, not paths.

## Consequences
- A new interface has an obvious home and cannot be confused with the CLI's files.
- No shims at the old module paths; every importer moved in the same change.
- No empty `interfaces/http/` placeholder; the convention is documented here instead.
- Tests stay flat in `tests/unit/test_cli_*.py`.
- Shared code may be duplicated or awkwardly placed until a second interface forces a hoist.

## Alternatives considered
- Keep flat `cli_*.py` files and add `http_*.py`: no structure, prefixes repeat the grouping.
- Hoist errors, session and signals to `interfaces/` now: speculative with a single interface.

Note: the `.importlinter` contract 1 ignore line moved to `june.interfaces.cli.jobs -> june.scheduling`.
