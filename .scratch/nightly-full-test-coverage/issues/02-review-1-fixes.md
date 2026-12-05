# 02 Review 1 fixes

Status: ready-for-agent

In `.github/workflows/nightly.yml`:
1. Alert job: only run on the default branch (`github.ref == format('refs/heads/{0}', github.event.repository.default_branch)`).
2. Alert job: act only when `test` result is `failure` (open/comment) or `success` (close); do nothing on `cancelled`/`skipped`.
3. Badge push: `git pull --rebase` and retry the push up to 3 times; add `badge` to the alert job's `needs` so a persistent badge failure opens the alert (treat badge `failure` as failure).
4. Summary step: add `--fail-under=0` to `coverage report --format=markdown`.
