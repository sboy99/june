---
name: factory
description: Run a fix or feature issue end to end: grill for spec, auto-write tickets, build, loop review and fix with fresh subagents until clean, then open a PR and tag the user. Invoke with /factory.
---

# Factory

Turn one fix or feature request into a reviewed pull request. Exactly one phase talks to the user (Phase 1). After the user approves the spec, run Phases 2 to 6 without asking questions.

The input is whatever the user typed after `/factory`: an issue reference or free text.

## Phase 0a: Resolve the issue

Detect the reference and load it yourself. Never ask the user to paste the issue.

- A Linear ID such as `ENG-123`, or a linear.app URL: call the Linear tools `get_issue` and `list_comments` for it. Also read its attachments, linked issues, parent and project, and view any embedded screenshots with `extract_images`. If the ID is ambiguous or not found, call `list_issues` with the ID as the query before giving up.
- A GitHub or GitLab number, `#123` or URL: read it with `gh issue view <n> --comments` (or the GitLab equivalent).
- Anything else: treat it as free text and use it as the starting description.

Build a context pack from what you loaded: title, description, comments, reproduction steps, error messages or logs, linked work, and the issue's labels (these tell you whether it is a bug, a feature or a chore). Carry the original issue ID through the whole run. Put it in the integration branch name, the spec, every ticket and the PR title, so the tracker links everything back to it.

If the issue is a bug (labelled bug, or the description reports wrong behaviour, an error or a regression), run Phase 0b next. Otherwise continue to Phase 0c.

## Phase 0b: Diagnose first (bugs only)

Before asking the user anything, run `/diagnosing-bugs` on the context pack. Reproduce the failure, find the root cause, and write a short diagnosis: how to reproduce, the cause with file and line references, and the smallest fix you would propose. If you cannot reproduce it, say so and say what you tried.

Then do Phase 0c, and pass the diagnosis into Phase 1 as pre-filled context so the grilling skips everything already answered and only asks about real decisions.

## Phase 0c: Load the repo setup

The repo is configured by `/setup-matt-pocock-skills`. Read what it recorded: the issue tracker (GitHub, GitLab, local files, other), the triage labels, and where docs, `GLOSSARY.md` and ADRs live. Use these for every issue, label and doc action below. Do not invent a different convention.

If no setup exists, stop and tell the user to run `/setup-matt-pocock-skills` once, then re-run `/factory`.

Also resolve now, without asking if possible: the base branch (`git symbolic-ref refs/remotes/origin/HEAD`), the test, typecheck and lint commands (from package.json, Makefile, CI config or AGENTS.md/CLAUDE.md), and the user's tracker handle (`gh api user -q .login` or equivalent). Ask only for what you cannot find, and fold those questions into Phase 1.

## Phase 1: Spec writer (interactive)

Invoke `/grill-with-docs` on the issue, seeded with the context pack and any diagnosis. Do not re-ask what the issue or diagnosis already answers. Let it interview the user, one question at a time, and let it update `GLOSSARY.md` and ADRs inline as it does.

When the grilling has resolved every branch, summarise in a short block:

- What will change and what will not (scope and non-goals)
- Key decisions made
- Acceptance criteria

Then ask exactly once: "Approve this and start the factory?" Wait for a clear yes. Revise and re-ask if the user wants changes.

After the yes, tell the user the factory is running unattended and stop asking questions. Everything below is autonomous.

## Phase 2: Write the spec and tickets (automatic)

1. Run `/to-spec` to publish the spec to the tracker from the grilled conversation. Do not interview again.
2. Run `/to-tickets` on that spec to create tracer-bullet tickets with blocking edges, using the tracker and labels from Phase 0c.
3. Create an integration branch off the base branch, named from the spec (for example `factory/<spec-slug>`).

Whenever a skill would ask "should I do X or Y?", pick the option that best fits the spec and the repo conventions, and record it under a "Decisions made autonomously" heading in the spec. Never ask the user.

## Phase 3: Build

Spawn a **builder subagent** with a fresh context. Give it only: the spec, the ticket list, the branch name, the test/typecheck/lint commands, and the instruction to use `/tdd` at the seams the spec names and to follow `/implement-spec`. It works ticket by ticket in dependency order, commits per ticket on the integration branch, and closes each ticket as it lands.

The builder reports back: tickets done, anything it could not do and why, and the output of the test, typecheck and lint commands.

If the builder is blocked on something only the user can resolve (missing credential, contradictory spec), do not guess. Mark that ticket blocked, finish everything else, and carry the blocker to the final PR description.

## Phase 4: Review (fresh reviewer every round)

Spawn a **reviewer subagent** that has not seen the builder's reasoning. Give it the spec, the diff against the base branch, and the instruction to run `/code-review` on the Standards and Spec axes. It must not edit code.

It returns findings, each tagged:

- **blocker**: wrong behaviour, spec not met, security issue, failing checks
- **should-fix**: real maintainability, test coverage or convention problem
- **nit**: taste only

Then, yourself:

1. Append a "Review round N" section to the spec on the tracker: what was found, what was decided, what changed.
2. Create one tracker ticket per blocker and should-fix finding, labelled as review or refactor work using the labels from Phase 0c, linked to the spec. Do not create tickets for nits; list them in the round summary only.
3. If a finding contradicts the spec, decide whether the spec or the code is wrong, update the spec if the spec was wrong, and note why.

## Phase 5: Fix loop

If Phase 4 produced any blocker or should-fix tickets, spawn a fresh builder subagent with the spec, the open review tickets and the branch, and have it fix them with the same rules as Phase 3. Then go back to Phase 4 with a fresh reviewer.

The loop ends when all of these are true:

- the latest reviewer reports zero blockers and zero should-fix findings
- test, typecheck and lint all pass
- every ticket from this run is closed or explicitly marked blocked

Circuit breaker: after 4 review rounds, or if a round reports the same blocker twice in a row, stop looping. Open the PR as a draft and say plainly in the description what is unresolved.

## Phase 6: Pull request

1. Push the integration branch.
2. Open one PR against the base branch, shaped by `/pr`. The body links the spec and every ticket, summarises the review rounds in a few lines, lists the autonomous decisions, and lists nits and blocked items if any.
3. Request review from the user and tag them with the handle from Phase 0c in the PR description.
4. If the source was a Linear issue, comment on it with the PR link and a one-line outcome, and move it to the team's in-review status (check `list_issue_statuses` for the exact name). Do not mark it done.
5. Do not merge. Do not force-push. Do not touch the base branch.

Finish with a short message to the user: the PR link, how many review rounds ran, and anything they must look at first.

## Rules

- Only Phase 1 may ask the user questions. After approval, decide and log instead of asking.
- Builders and reviewers are always fresh subagents, so the reviewer never grades work it watched being made.
- Never merge, never delete branches you did not create, never rewrite shared history.
- Stop and report instead of continuing if an action would be destructive or irreversible and the spec does not cover it.
