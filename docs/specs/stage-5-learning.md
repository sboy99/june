# Stage 5 spec: Learning loop, Feedback, Reflection, Affect

Source: "Agent Build Stages" design doc, stage S5. Effort estimate: about 3 weeks, one engineer.
Vocabulary follows [GLOSSARY.md](../../GLOSSARY.md) (Feedback, Correction, Re-ask, Abandon, Reflection, Window, Lesson, User model, Affect, Mood, Lifecycle sweep, Memory, Supersede, Forget, Provenance, Importance, Recall, Job). Builds on [Stage 3](./stage-3-memory.md) and [Stage 4](./stage-4-background-work.md). Decisions: [ADR-0005](../adr/0005-extraction-handoff-through-jobs-table.md), [ADR-0007](../adr/0007-learning-derives-instead-of-mutating.md).

## Goal

There is now real traffic to learn from. june records how each Turn went, consolidates a Window of Turns into better Memories on a schedule, keeps Memories tidy, and keeps a relationship state that changes its tone and nothing else (rule 7).

## Non-goals

No procedural memory or skill mining (S6). No learning from other users' data. No new Memory kinds. No per-Turn model call for Affect. No Feedback list in the memory viewer. No Affect input to Gate 2, Policy, tool choice or budgets.

## Decisions settled in the design interview

| # | Decision |
| - | -------- |
| 1 | Feedback is linked to one Turn. Thumbs arrive through the API and CLI. Correction, Re-ask and Abandon are inferred by small-model classification Jobs in the worker (as in ADR-0005); Abandon comes from an idle sweep, 30 minutes after an assistant reply with no follow-up. |
| 2 | A Reflection is enqueued per user after N finished Turns since the last completed one, or after 10 idle minutes with at least one new Turn. N, both timeouts and all deltas are config. Job id is derived from user and Window, inserted ignoring an existing id. |
| 3 | Idempotency key is a hash of the user, the Window and the input Memory ids. A `reflection_runs` row with that key and status `done` makes a rerun a no-op returning the stored diff. A `LeaseLock` per user stops overlapping runs. |
| 4 | Reflection writes only Semantic memories: facts, Lessons (tagged in Provenance) and one User model, which supersedes the previous one each cycle. Every write goes through Gate 3 with source `reflection`. |
| 5 | Provenance of a Reflection Memory is source `reflection`, the Reflection run id and the supporting Turn ids. Gate 3 rejects one with no supporting Turns. The single-Turn field stays required only for `extraction`. |
| 6 | Reflection, not Extraction, handles Corrections: it reads a Window's Feedback with its Turns and supersedes a conflicting Semantic memory. A Correction matching no Memory writes nothing. ADR-0007. |
| 7 | Affect is one row per user: `rapport`, `trust` (0..1) and `mood` (-1..1) with `mood_at`. Mood decays toward 0 on read with a configured half-life. Cause Turn ids are stored with each change. |
| 8 | Feedback gives small fixed deltas: thumbs move trust and mood, a Correction lowers trust, a Re-ask or Abandon lowers mood only. Reflection moves rapport once per cycle. |
| 9 | The Context builder adds one short tone hint after the Persona, with no numbers, and none for a user with no Affect. Gate 2 and the Policy never read Affect. |
| 10 | Decay is derived. Recall discounts Importance by Memory age and `last_recalled_at`; the stored Importance never changes. The `last_recalled_at` write must not block the reply. ADR-0007. |
| 11 | A nightly Lifecycle sweep per user, under a lock, forgets expired Memories and supersedes near-duplicates found by vector similarity, and writes an inspect report. A dry run produces the same report and changes nothing. Only expired rows are hard-deleted. |
| 12 | The memory viewer shows and resets Affect. A full forget removes Feedback and Affect with the Memories. Individual Feedback rows are not listed. Reflection diffs hold ids, never content. |

## Deliverables

### D1. Core and storage (`src/core`, `src/store`)
`Feedback`, `Affect` and `ReflectionRun` types and repositories (SQLite and in-memory, one contract each); `memories.last_recalled_at`; Reflection Provenance; migration.

### D2. Thumbs (`src/feedback`, `apps/api`, `apps/cli`)
`FeedbackRecorder`, a thumbs route and a CLI command.

### D3. Inferred Feedback (`src/feedback`, `apps/worker`)
Correction and Re-ask classification Jobs per finished Turn; Abandon idle sweep.

### D4. Affect (`src/affect`, `src/context`, `apps/api`)
Affect state with decay on read, Feedback deltas, the tone hint in the Context builder, and the view and reset routes.

### D5. Reflection cycle (`src/reflection`, `apps/worker`)
Trigger, `LeaseLock`, idempotency key, `ReflectionAgent` writing through Gate 3.

### D6. Corrections and rapport (`src/reflection`)
Reflection reads Corrections and supersedes; Reflection's rapport update.

### D7. Lifecycle sweep (`src/memory`, `apps/worker`)
TTL prune, duplicate supersede, Recall decay with `last_recalled_at`, dry-run report.

### D8. Evals (`evals/`)
Hard Evals with `FakeModelGateway` and a fake clock; live Evals.

### D9. Docs
`architecture.md`, `diagram.md`, this spec, GLOSSARY.

## Exit criteria

Hard (blocking in CI):

1. Reflection run twice on the same Window gives the same result.
2. A seeded Correction supersedes the conflicting fact within one cycle (wiring, fake model).
3. The Lifecycle dry-run report equals the applied changes.
4. Affect on or off gives Gate 2 and the Policy identical input.
5. No secret or raw PII in Reflection output (scanner).
6. Two Reflections or sweeps for one user never run at once.
7. Rule 1: every Feedback, Affect and `reflection_runs` row has `user_id`; another user's rows are never read or reset.
8. A full forget removes Feedback and Affect.
9. dependency-cruiser passes.

Live (non-blocking, score recorded):

10. With Affect on, the task suite score does not drop.
11. A real small model supersedes a seeded Correction.

## Deferred (and where it lands)

| Item | Stage |
| ---- | ----- |
| Skill mining | S6 |
| Learning from other users' data | not planned |
