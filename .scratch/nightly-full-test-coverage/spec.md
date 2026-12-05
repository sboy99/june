# Nightly full test with coverage

Source: user request (no tracker issue). Branch: `factory/nightly-full-test-coverage`.

## Goal
Every night CI runs the full test suite with coverage, publishes the result, keeps a coverage badge current, and raises an alert issue on failure.

## Scope
- Add `pytest-cov` to the dev dependency group; refresh `uv.lock`.
- Coverage config in `pyproject.toml` (`[tool.coverage.*]`): source `src/june`, branch coverage off unless cheap, `fail_under = 80`.
- New `.github/workflows/nightly.yml`: `schedule` (cron) + `workflow_dispatch`; `permissions: contents: read` at top, elevated per job only.
  - `test` job: matrix Python 3.12 and 3.13, `uv run pytest --cov --cov-report=xml --cov-report=term`. Coverage gate applies on both. The 3.12 leg writes a coverage table to `$GITHUB_STEP_SUMMARY` and uploads `coverage.xml` + HTML as artifacts.
  - `badge` job (needs `test`, only on default branch, `contents: write`): compute total % from the 3.12 coverage.xml, write a shields endpoint JSON `badges/coverage.json` (label, message, color by threshold), commit only if changed as `github-actions[bot]` with message `chore: update coverage badge`, push.
  - `alert` job (needs `test`, `if: always()`, `issues: write`): on failure open or comment on a single open issue labelled `nightly-failure` (create label if missing); on success close that issue with a comment.
- README: coverage badge via `https://img.shields.io/endpoint?url=<raw badges/coverage.json>` using the repo's owner/name.
- Docs: short "Nightly" note in `CONTRIBUTING.md` if it has a CI section.

## Non-goals
Codecov, changes to `ci.yml`/`evals.yml`, lint/types/Docker in nightly.

## Acceptance
- Workflow YAML parses; actionlint if available.
- Locally: `uv run pytest --cov` passes with the configured gate; a forced low `--cov-fail-under=100` fails.
- Badge JSON generation script/step verified locally against a real coverage.xml.
- `make check` passes.
- Workflow cannot loop: badge commit uses `[skip ci]`-safe path (only pushes to `badges/`; `ci.yml` push trigger on main is acceptable but commit message includes `[skip ci]`).

## Decisions
- Coverage measured today: 98%, so floor is 80% as approved.
- `main` is not branch protected, so the bot push works; if protection is added later the badge job must be revisited.
- One ticket: dependency, config, workflow and docs ship together.
- Classification: needs-human-review (CI/infra).
- Badge computed by `.github/scripts/coverage_badge.py` (stdlib only) so it is testable locally; colors: >=90 brightgreen, >=80 green, >=70 yellow, >=60 orange, else red.
- `coverage.xml`, `htmlcov/`, `.coverage` added to `.gitignore`. Branch coverage left off.
- Cron `17 2 * * *`. Alert job uses env vars only; `gh label create` failure (exists) is tolerated. actionlint not installed; YAML parse verified with pyyaml.
- README badge URL hardcodes sboy99/june on `main` (from origin remote).

## Review 1
Found: no blockers. Should-fix: (1) alert job has no default-branch guard, so a dispatch on a feature branch can open/close the shared issue; (2) a cancelled `test` run is treated as failure; (3) badge push has no rebase/retry and its failure is not alerted. Nits: summary step re-applies `fail_under`; `gh label create ... || true` hides real errors; `--limit 1` on close; tag-pinned actions; implicit system python; badge colour vs rounding; 60-day cron disable.
Decided: fix 1-3 and the cheap `--fail-under=0` nit. Leave the other nits (tag pins match the repo's other workflows; cron disable is a platform limit, documented as risk).
Changed: see ticket 02.

## Review 2
Found: no blockers, no should-fix. Review 1 fixes verified; needs/if semantics with skipped results and the retry loop under `bash -e` are correct. Nits: unguarded `gh issue list` before the no-op check; pointless final `git pull --rebase`; implicit pull upstream; badge stays stale while tests are red (matches spec); `--limit 1`; duplicate `htmlcov/` in `.gitignore`.
Decided: leave all nits (harmless).
Changed: nothing.
