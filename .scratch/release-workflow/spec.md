# One-click release workflow

Source: user request (no tracker issue). Branch: `factory/release-workflow`.

## Goal
Releasing `0.2.3` updates the version everywhere and writes the changelog, from one workflow.

## Scope
- New `.github/workflows/release.yml`, `workflow_dispatch` with required `version` input (`X.Y.Z`, no `v`).
- Replaces `.github/workflows/changelog.yml` (deleted; its behavior is absorbed).
- Steps: validate semver and that tag `vX.Y.Z` does not exist; bump `version` in `pyproject.toml`; `uv lock` to refresh `uv.lock`; regenerate `CHANGELOG.md` with git-cliff using `--tag vX.Y.Z`; commit `chore: release vX.Y.Z` to the default branch; create tag; push; `gh release create` with this release's notes (`--latest --strip header` style).
- Run only on the default branch; abort otherwise. Gate on checks: run `make check`-equivalent (`uv run` lint/types/arch/test) before committing.
- Tests asserting `june 0.1.0` read the version from `importlib.metadata.version("june")` instead.
- Docs: short "Releasing" section in `CONTRIBUTING.md`.

## Non-goals
PyPI publish, Docker tagging, release PR flow.

## Acceptance
- `grep -rn "0\.1\.0" tests src` finds no hardcoded version.
- `make check` passes.
- Workflow YAML is valid (actionlint if available / yaml parse); version bump logic verified locally on a copy (sed/uv result is `version = "X.Y.Z"` only in `[project]`).
- Workflow uses only default `GITHUB_TOKEN` with `contents: write`.

## Decisions
- Direct push to default branch (user approved). Fails loudly if branch protection blocks it.
- `chore:` commits are skipped by cliff, so the release commit does not pollute the changelog.
- One ticket: workflow, test de-hardcoding and docs ship together.

## Review 1
Found: no blockers. Should-fix: (1) non-atomic push of commit+tag wedges re-runs; (2) only existing tag is `0.1.0` (no `v`), `cliff.toml` `tag_pattern` ignores it so first changelog lumps all history under the new version; (3) CHANGELOG.md untracked (intended, first release adds it). Nits: bump check too loose (4); leading zeros allowed (5); redundant uv sync (6); checkout ref (7); docker job not gated (8).
Decided: fix 1, 2, and nit 4 (cheap). Leave 3, 5-8: intended or harmless. Recovery for a failed `gh release create` is documented in CONTRIBUTING.
Changed: see ticket 02.

## Review 2
Found: no blockers. Should-fix: `cliff.toml` body template's trailing `\` after each bullet swallows the newline, so groups with several commits render on one line (verified by reviewer with local git-cliff). Nits: redundant `uv sync`; `--unreleased` only on notes step. Decided: fix the template (ticket 03); leave nits. Changed: see ticket 03.
