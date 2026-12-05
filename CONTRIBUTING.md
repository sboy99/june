# Contributing

## Setup

Python 3.12 and [uv](https://docs.astral.sh/uv/). Run `uv sync`, then `make check`. The [README](README.md) has the full quickstart.

## Commands

- `make check`: lint, format check, types, architecture contracts and tests. It must pass before a PR.
- `make arch`: the architecture contracts only.
- `make eval`: behavior evals (`evals/`) against the configured model. It is not part of `make check` and needs a real provider to be meaningful; see [evals/README.md](evals/README.md).

## Layout

Each module under `src/june/` has `ports.py`, `domain/`, `application/` and `adapters/`; a folder with nothing to hold is not created ([ADR 0021](docs/adr/0021-domain-application-adapters-in-every-module.md)). Each interface is its own package, `interfaces/<name>/` ([ADR 0022](docs/adr/0022-interfaces-one-package-per-interface.md)). [ARCHITECTURE](docs/ARCHITECTURE.md) has the module map and what is built.

`make arch` enforces five import-linter contracts (`.importlinter`):

1. Module layers: higher layers import lower ones, never the reverse.
2. Inside every module: adapters over application over domain.
3. Pure domain: no pydantic, sqlite3, httpx, vendor SDKs, asyncio or adapters.
4. Adapters private: only the composition root and tests import adapters.
5. Vendor SDKs stay in adapters.

## Conventions

- Domain code uses frozen dataclasses and plain functions; pydantic only at the edges.
- Ports are `typing.Protocol`; adapters never subclass them.
- Absolute imports, no `import *`, no relative imports across packages.
- A module's `__init__.py` is its public API; do not reach into another module's subfolders.
- Names come from [docs/GLOSSARY.md](docs/GLOSSARY.md); a new concept adds an entry in the same PR.
- Soft limits: functions under about 50 lines and files under 800. Exceeding one needs a reason in review.
- Only `config.py` reads environment variables, and only `composition.py` wires things together.

## Add an adapter

Implement the port in the module's `adapters/`, register it in `composition.py`, and add tests.

## Add a module

Create the package with a docstring, `__all__` and `ports.py`, plus `domain/`, `application/` and `adapters/` as needed. Add it to the layers contract in `.importlinter` and to the other contracts as described in [ARCHITECTURE](docs/ARCHITECTURE.md#where-to-add-things), and add glossary terms.

## Specs and tickets

Work is tracked as markdown under `.scratch/<feature>/`: a `spec.md` and one file per ticket in `issues/NN-<slug>.md`, each with a `Status:` line (see [docs/agents/issue-tracker.md](docs/agents/issue-tracker.md)). Write or read the spec first, then build one ticket at a time.

## ADR process

Copy `docs/adr/0000-template.md`, keep it to one page, and open a PR. If a change contradicts an existing ADR, say so in the new one.

## Commits

`<type>: <description>`, where type is one of `feat`, `fix`, `refactor`, `docs`, `test`, `chore`, `perf` or `ci`. Add a short body when the reason is not obvious.

## Releasing

Run the `release` workflow from the default branch (Actions, Run workflow) with `version` as `X.Y.Z`. It runs `make check`, bumps `pyproject.toml` and `uv.lock`, regenerates `CHANGELOG.md` with git-cliff, commits `chore: release vX.Y.Z` straight to the default branch, tags `vX.Y.Z` and publishes a GitHub Release. It fails if the version is malformed or the tag exists, and if branch protection blocks the push. The commit and tag are pushed atomically; if `gh release create` fails afterwards, run it by hand: `gh release create vX.Y.Z --title vX.Y.Z --latest --notes-file RELEASE_NOTES.md` (or paste this release's section of `CHANGELOG.md`).

## Nightly

The `nightly` workflow runs the full suite with coverage (Python 3.12 and 3.13, gate `fail_under = 80` in `pyproject.toml`) every night and on demand. On the default branch it commits `badges/coverage.json` (the README badge) with `[skip ci]`; if branch protection is added, that push needs revisiting. A failure opens or updates one issue labelled `nightly-failure`; the next pass closes it. Run locally with `uv run pytest --cov`.

## PR checklist

- [ ] `make check` passes
- [ ] Tests cover new behavior through the CLI or architecture seams
- [ ] Glossary and ADRs updated if needed
