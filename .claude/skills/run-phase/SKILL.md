---
name: run-phase
description: "Run a Linear project's current phase end to end: for each issue, spec it, implement it, open a stacked PR, and keep Linear status in step. Use when the user says 'run the phase', 'execute the current phase', or names a Linear project to work through."
disable-model-invocation: true
---

Execute every open issue in the current phase of a Linear project, one at a time, producing one stacked PR per issue.

Input: a phrase naming the project (e.g. `run-phase june`). If it matches zero or several projects, ask.

## 1. Resolve project and phase

1. `list_projects` with the phrase, then `get_project`. State the project name.
2. `list_milestones` for the project. The **current phase** is the first milestone, in order, that still has open issues (not Done/Canceled). State its name.
3. `list_issues` for that milestone and project. Drop Done/Canceled issues. Order by phase number in the title or identifier (`P4.6` before `P4.7`, `SHIP-336` before `SHIP-337`).
4. Honor blockers: an issue whose blocker is still open must come after it. If the order is unclear, show the list and ask once.
5. Show the ordered list, then proceed without further confirmation.

## 2. Per issue, in order

Let `N` be the issue identifier (e.g. `SHIP-337`) and `Pn.m` its phase tag from the title.

1. **Branch.** Use the issue's Linear `gitBranchName` (from `get_issue`).
   - First issue: branch from up-to-date `main`.
   - Later issues: branch from the previous issue's branch (the stack).
2. **Linear → In Progress** (`save_issue`, state "In Progress"). Do it now, without asking.
3. **Spec.** Call the Skill tool with `to-spec`, passing the issue identifier. Fetch the issue with `get_issue` and `list_comments` as its source. No interview: skip the seam check unless the issue is genuinely ambiguous. Save to `.scratch/<feature-slug>/spec.md` with one ticket in `.scratch/<feature-slug>/issues/01-<slug>.md`, per `docs/agents/issue-tracker.md`. Put `Source: Linear N` and the stacked-on branch in the spec header. Commit: `docs: spec for <feature> (N, Pn.m)`.
4. **Implement.** Call the Skill tool with `implement-spec`, pointing at that spec. It commits to the current branch. Final commit: `feat: <feature> (N, Pn.m)`. `make check` must pass.
5. **PR.** Push with `-u`. Open it with `gh pr create`:
   - base: `main` for the first issue, otherwise the previous issue's branch
   - title: the feat commit subject
   - body: written with the `pr` skill; mention `Stacked on #<previous PR>` when stacked and `Closes N`
6. **Linear → In Review** (`save_issue`). Do it right after the PR exists.
7. Move straight on to the next issue. Stay on the issue's branch until the next one is created from it.

## 3. Finish

Print a table: issue, branch, PR URL, Linear status. Never merge a PR.

## Rules

- **Stop on failure.** If a spec can't be written, `make check` fails after a reasonable fix attempt, or a push/PR step errors, stop. Leave that issue In Progress, report what failed, and do not start later issues. They stack on it.
- **Resume.** If an issue already has a branch or PR, reuse it: skip finished steps, never recreate or force-push. A stacked PR whose parent has merged should be retargeted to `main` with `gh pr edit --base main`.
- **Architecture.** Follow `AGENTS.md`: read the glossary and the ADRs for the area. A new concept needs a glossary entry in the same PR.
- **Commits.** Conventional format, no co-author trailer unless the user asks.
