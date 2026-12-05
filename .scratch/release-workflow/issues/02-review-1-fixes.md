Status: ready-for-agent

# 02 Review 1 fixes
1. `release.yml`: push commit and tag with one `git push --atomic origin "HEAD:$DEFAULT_BRANCH" "v$VERSION"`. Document in CONTRIBUTING that if `gh release create` fails after the push, run it by hand with the notes.
2. `cliff.toml`: `tag_pattern = "v?[0-9].*"` so the existing `0.1.0` tag bounds the first changelog. Check with `git cliff` locally if installed (or reason from docs).
3. `release.yml`: after the sed, verify with `uv version --short` (or a tomllib one-liner reading `[project].version`) equals `$VERSION` instead of the loose grep.
Then `make check`, commit `fix: ...`.
