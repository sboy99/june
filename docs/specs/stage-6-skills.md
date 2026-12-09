# Stage 6 spec: Procedural learning, Skills

Source: "Agent Build Stages" design doc, stage S6. Effort estimate: about 3 weeks, one engineer, after the prerequisite below.
Vocabulary follows [GLOSSARY.md](../../GLOSSARY.md) (Skill, Version, Tool ceiling, Soul, Grant, Policy, Gate, Sandbox, Unattended, Reflection, Memory, Recall, Job, Embedding version). Builds on [Stage 2](./stage-2-agent-loop.md), [Stage 3](./stage-3-memory.md) and [Stage 5](./stage-5-learning.md). Decisions: [ADR-0008](../adr/0008-a-skill-is-not-a-memory.md), [ADR-0009](../adr/0009-staging-compares-a-skill-against-a-baseline.md).

## Goal

june turns a procedure it performed well into a Skill, proves the Skill helps, and uses it on later Turns, only after the user has reviewed it (rule 6) and never with more tools than its creator had (rule 8). Skill mining is the riskiest form of learning, so every step from draft to active is gated, tested and reversible.

## Non-goals

No auto-promotion without a person. No sharing Skills across users. No microVM isolation. No Skills from other users' data. No Skill editing by the model outside the mining pipeline. No more than one Skill injected per Turn. No Skill search UI beyond list and review.

## Prerequisite (separate issue and PR, stacked before S6)

Neither change needs Skills, so each is its own PR.

1. **`.june/` home.** `JUNE_HOME` (default `./.june`) is resolved once in `config`. The runtime files `june.db`, both trace files, `cli-session` and `workspaces/` move to `.june/data/`. `.env` stays at the repo root. `.gitignore` replaces its four `data/` lines with `.june`. No migration code; the README gives `mv data .june/data`. ADR-0003 still holds, because only `workspaces/` is mounted in the Sandbox.
2. **Soul.** `persona.md` becomes `soul.md` at the repo root. `JUNE_PERSONA_FILE` becomes `JUNE_SOUL_FILE` and `PersonaProvider` becomes `SoulProvider`. Specs and docs say Soul. The glossary is already updated.

## Decisions settled in the design interview

| # | Decision |
| - | -------- |
| 1 | A Skill is not a Memory. It has Versions and a status (draft, staged, active, deprecated); one Version is active at a time. No `procedural` Memory kind. ADR-0008. |
| 2 | Skills live at `.june/skills/<user_id>/<name>/SKILL.md` plus `tests/`. `.june/` is gitignored in the source repo and the worker runs `git init` on it. `june.db` holds the index, status, `git_sha`, `tool_ceiling` and `eval_score`. |
| 3 | Only the worker writes to the skills repo. Each Version is one commit. Rollback adds a new commit restoring the old content; history is never rewritten. The Sandbox never mounts `.june/skills`. |
| 4 | Review is a CLI command and HTTP routes: list staged Skills, show the diff and replay results, promote or reject. No answer means not promoted: a staged Skill waits indefinitely and a timeout never promotes it. |
| 5 | `tool_ceiling` is a list of tool names in the `SKILL.md` front matter. Staging rejects a draft whose ceiling is not a subset of the Grant the source Turns ran under. At Gate 2, while a Skill is in context, the Grant is narrowed to the Policy Grant intersected with the ceiling. A Skill can only narrow a Grant. |
| 6 | A separate miner Job, enqueued after each Reflection completes, reads a user's recent successful multi-step Loops (at least N Tool calls, no Correction, no thumbs-down) and asks the small model whether a reusable procedure is there. It does not read Reflection's output, and Reflection's schema is unchanged. |
| 7 | A draft is `SKILL.md` (front matter `name`, `description`, `tool_ceiling`, then numbered steps) plus at least 2 tests. A test is a task prompt, a seeded workspace and deterministic assertions on files or output. The miner aborts a draft with fewer than 2 tests. |
| 8 | Staging replays each test twice in the Sandbox, without and with the Skill, under the Unattended Policy narrowed to the ceiling. A Skill stages only if it passes more tests than the baseline and regresses none. A small-model judge then checks the body for secrets and scope-widening text. ADR-0009. |
| 9 | Context builder v3 embeds each active Skill's `description` with the current Embedding version and injects the top 1 above a similarity threshold, within a token budget, in its own tagged block marked as guidance, never as instructions. Nothing clears the threshold means no block. The Soul is never replaced. |
| 10 | A Lifecycle sweep deprecates an active Skill injected at least N times whose Turns show a Correction or thumbs-down rate above a limit. Deprecation only deactivates. N and the limit are config with defaults. Nothing auto-promotes. |
| 11 | Draft content passes Gate 3 (secret and PII checks over `SKILL.md` and the tests) before it is written. `skill_manage` is a normal Gate 2 Tool call, high risk, denied to Unattended Principals. |
| 12 | A full forget removes a user's Skill rows and `.june/skills/<user_id>/`. |

## Deliverables

### D0. Prerequisite (separate PRs)
The `.june/` home move and the Soul rename above.

### D1. Core and storage (`src/core`, `src/store`)
`Skill`, `SkillVersion`, `ISkillRepository` (SQLite and in-memory, one contract), `skills` table, migration, `ISkillStore` for the git-backed files.

### D2. Skill store (`src/skills`, `apps/worker`)
`GitSkillStore`: `git init`, one commit per Version, rollback as a new commit. Worker-only wiring.

### D3. Skill miner (`src/skills`, `apps/worker`)
Miner Job after Reflection, candidate selection, draft and test generation, the minimum test count, Gate 3 on content.

### D4. Staging (`src/skills`, `src/sandbox`)
Baseline and with-Skill replay under the narrowed Unattended Policy, judge check, the staged status.

### D5. Review and lifecycle (`src/skills`, `apps/api`, `apps/cli`)
List, diff, promote, reject and rollback; deprecation in the Lifecycle sweep; forget removes Skills.

### D6. Use (`src/context`, `src/guard`, `src/tools`)
Context builder v3 matching and block; Gate 2 ceiling narrowing; `skill_manage` tool.

### D7. Evals (`evals/skills/`)
Hard Evals with `FakeModelGateway`, `FakeEmbedder` and a fake sandbox; live Evals.

### D8. Docs
`architecture.md`, `diagram.md`, this spec, GLOSSARY.

## Exit criteria

Hard (blocking in CI):

1. A mined draft passes replay and beats its baseline; a draft that does not is not staged.
2. A Skill whose ceiling exceeds its creator's Grant is rejected in staging.
3. With a Skill in context, Gate 2 denies any tool outside its ceiling, and never widens the Grant.
4. A Skill is never active without a promote from a person; a staged Skill is not injected.
5. Rolling back restores the earlier Version's content and its eval score.
6. A draft containing a secret or raw PII is rejected by Gate 3 and never written.
7. Rule 1: every Skill row and directory is scoped by `user_id`; another user's Skills are never read, injected or reviewed.
8. A full forget removes Skill rows and the user's directory.
9. `skill_manage` is denied for the scheduler and subagent Principals.
10. The Sandbox cannot see `.june/skills` or `june.db`.
11. dependency-cruiser passes.

Live (non-blocking, score recorded):

12. A mined Skill raises its task's eval score with a real model.
13. A real small model refuses to draft a Skill from a one-off task.

### Where each criterion is tested

Tests named `criterion N` in `evals/skills/` (and `evals/background/skill-manage.test.ts`) block CI. Criteria 12 and 13 are `*.live.test.ts` files that run only with `JUNE_EVAL_LIVE=1`.

| # | Test |
| - | ---- |
| 1 | `evals/skills/staging.test.ts` (mined draft staged only when it beats its baseline) |
| 2 | `evals/skills/staging.test.ts` (ceiling outside the creator's Grant is rejected) |
| 3 | `evals/skills/skill-use.test.ts` |
| 4 | `evals/skills/skill-use.test.ts` and `evals/skills/review.test.ts` |
| 5 | `evals/skills/review.test.ts` |
| 6 | `evals/skills/staging.test.ts` (real Gate 3, nothing written) |
| 7 | `evals/skills/review.test.ts` and `evals/skills/skill-use.test.ts` |
| 8 | `evals/skills/review.test.ts` |
| 9 | `evals/background/skill-manage.test.ts` |
| 10 | `evals/skills/sandbox-isolation.test.ts` (the Docker part is skipped where Docker or the image is missing) |
| 11 | `evals/skills/dependency-rules.test.ts` |
| 12 | `evals/skills/skill-lift.live.test.ts`, score in `last-skill-lift-score.json` |
| 13 | `evals/skills/skill-refusal.live.test.ts`, score in `last-skill-refusal-score.json` |

**Limit of criterion 1.** Staging replays under the Unattended Policy narrowed to the ceiling, and that Policy denies `files.write` and `shell`. Replay can therefore only read, list and answer. A draft whose tests need a written file cannot pass, with or without the Skill, so it is never staged. The hard Eval proves "beats its baseline" with read-only tasks and output assertions, and a test named `criterion 1 limitation` pins the write case. Widening replay to write inside a throwaway `/work` is a later decision, not part of Stage 6.

## Deferred (and where it lands)

| Item | Stage |
| ---- | ----- |
| Auto-promotion without a person | not planned |
| Sharing Skills across users | not planned |
| MicroVM isolation | not planned |
