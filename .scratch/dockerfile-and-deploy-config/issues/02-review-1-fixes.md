# 02 Review 1 fixes

Status: ready-for-agent
Blocked by: none
Spec: ../spec.md

1. `.github/workflows/evals.yml`: default `JUNE_LLM_PROVIDER` with `${{ vars.JUNE_LLM_PROVIDER || 'openai' }}` so a missing variable does not produce an empty (invalid) value.
2. `docs/DEPLOY.md` sandbox section: state that with the local backend `run_command` runs as the same user as the june process, so it can read the process environment (including `JUNE_LLM_API_KEY`), and has unrestricted outbound network. Anyone who can steer the Agent into `run_command` can reach both. Align with ADR 0014.
