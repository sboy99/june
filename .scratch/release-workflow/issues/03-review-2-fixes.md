Status: ready-for-agent

# 03 Review 2 fixes
`cliff.toml` body: make each commit a separate bullet line (remove the swallowing `\` or add `\n`). Verify with `uvx git-cliff --config cliff.toml --tag v0.2.3` that a group with several commits renders one bullet per line and groups stay separated. Run `make check`, commit `fix: ...`.
