---
name: factory
description: Take an issue (Linear ID, GitHub #, or text) from grill to merged or human-flagged PR. Spec, minimal tickets, build, review loop, PR watch. Invoke with /factory.
---

# Factory

Issue in, PR out. Grill first, then run unattended.

## Ask rule

Only Phase 1 asks the user. After "Approve and start", never ask. No AskUserQuestion, no plan-mode prompts, no "should I...?".

Any skill or subagent that asks a question: answer it yourself. Pick the default: the recommended option, else the one that fits the spec and repo conventions. Log it. Continue.

Tell every subagent: "Never ask the user. Pick the default. Return each as `Q | default | why` under `decisions`."

## Decision log

One table, `## Decisions`, in the spec. Columns: `Phase | Question | Answer | By | Why`. `By` is `user` or `auto`.

Append the moment it happens, not at the end. Also print one line in chat: `Decision: <Q> -> <A>`. Never wait for a reply.

Log every grill Q&A (`By: user`) and every auto answer. Merge subagent `decisions` into it after each phase. The PR body links this table.

## 0. Resolve

Load the issue yourself. Never ask for a paste.

- Linear ID or URL: `get_issue`, `list_comments`, attachments, `extract_images`.
- GitHub `#n` or URL: `gh issue view n --comments`.
- Else: input is the description.

Keep the issue ID in branch, spec, tickets, PR title.

Read the `/setup-matt-pocock-skills` config: tracker, labels, doc paths. Missing: stop, say run it. Find base branch, test/typecheck/lint commands, user's handle.

Bug? Run `/diagnosing-bugs` first. Reproduce, root cause, smallest fix. Feed it to Phase 1.

## 1. Grill (interactive)

`/grill-with-docs`, seeded with issue and diagnosis. Skip anything already answered. Grill until every branch is resolved. All questions happen here.

Before approval, also settle what later phases would ask: scope and non-goals, ticket count, test expectations, risky areas, merge policy. Do it by showing defaults, not by asking each one.

End with a block: scope, non-goals, acceptance criteria, and "Defaults I'll use" (each predictable choice and its default). Ask once: "Approve and start?" Wait for yes. Changes to defaults: apply, re-ask.

Then log the grill Q&A and defaults to the spec, and go unattended.

## 2. Spec and tickets

`/to-spec`, then `/to-tickets`. No interview. Spec includes the Decisions table.

Fewest tickets possible:

- One ticket = one vertical slice, reviewable alone.
- Merge tickets that touch the same files or seam, can't be verified alone, or ship together.
- Never split by layer (model, API, UI) or by step (code, tests, docs).
- Small fix: one ticket. Typical: 1 to 3. More than 3 needs a reason in the spec.

Branch: `factory/<ID>-<slug>` off base.

## 3. Build

One fresh builder subagent for the whole spec. Run `/implement-spec` on the spec from Phase 2 (pass its ID or link), with branch and commands. No `/tdd`. Commit per ticket, close tickets. Parallel builders only for tickets with no shared files.

Blocked on something only the user can fix: mark ticket blocked, finish the rest, report in PR.

## 4. Review

Fresh reviewer subagent. Gets spec and diff only. Runs `/code-review`. No edits.

Findings: blocker, should-fix, nit.

Then:

1. Append "Review N" to the spec: found, decided, changed.
2. Open ONE ticket for all blockers and should-fix items this round. Not one per finding. No tickets for nits.
3. Spec wrong, not code? Fix the spec and log it.

## 5. Fix loop

Open review ticket: fresh builder fixes it, back to 4 with a fresh reviewer.

Done when: no blockers or should-fix, tests/typecheck/lint pass, all tickets closed or blocked.

Stop after 3 rounds or the same blocker twice. Open PR as draft, state what's unresolved, classify as needs-human-review.

## 6. PR and classify

Push. One PR via `/pr`: links spec, tickets and Decisions table, review summary, nits, blocked items.

Linear source: comment PR link, move to in-review.

Classify. **needs-human-review** if any:

- architecture: new module boundary, dependency, data model, migration, public API, ADR touched
- auth, security, permissions, secrets
- infra, CI, build, deploy config
- large or destructive change: over ~400 changed lines, or deleted subsystems
- loop tripped, blocked tickets, or unresolved findings
- you are unsure

Else **routine**.

needs-human-review: add the label (create it if missing), tag the user's handle with a two-line reason. Do not merge. Still run Phase 7 to keep it green.

## 7. Watch the PR

Poll every ~60s: `gh pr checks`, `gh pr view --json mergeable,mergeStateStatus,reviewDecision`. Give up after 60 min and tag the user.

- **Conflict**: merge or rebase base, resolve, rerun tests, push. Conflict you can't resolve confidently: needs-human-review.
- **CI red**: `gh run view --log-failed`. Fix root cause, push. Flake: rerun once. Same failure after 3 fixes: needs-human-review.
- Never skip, delete, or weaken tests or checks to get green.
- Never use `--admin`, never bypass branch protection.

Routine, checks green, no conflicts, required approvals met: `gh pr merge`, using the repo's default merge method. Blocked by a required human approval: tag the user instead.

After merge: Linear issue to done, delete your branch. Tell the user: PR link, merged or flagged, why, and the count of auto decisions.

## Rules

- Builders and reviewers are always fresh. No self-review.
- No force-push to shared branches.
- Irreversible and not in spec: stop and report.
