# Diagram explanations

Deep dives for each diagram in `docs/diagrams/`. Update the matching section when a diagram changes. Summary and folder layout live in [architecture.md](./architecture.md).

![Agent architecture v1.1](./diagrams/architecture-diagram-v1.png)

## Agent architecture v1.1

The diagram has five regions: the **Generic LLM flow** (orange, the request path), the **Loop** (blue, the agent and its tools), **Memory** (green), **Scheduler / workers** (purple), and a cross-cutting **Observability + evals** bar (pink). Four red **guardrail gates** sit on the paths where data crosses a trust boundary.

Legend: white boxes were in the original diagram and are extended, yellow boxes are new, and red boxes are guardrail gates.

### 1. Request path (Generic LLM flow)

`Interfaces → Session Manager → Gate 1 → Context Builder → LLM Q&A Agent → Gate 4 → Reply`

- **Interfaces**: CLI, API and chat apps.
- **Session Manager**: attaches `user_id` and `session_id` to every request.
- **One Turn, one module**: chat and scheduled Runs run this path through `TurnRunner` (`src/turn`): `admit` applies Gate 1, then `execute` builds the context, stores the message, records the Skill injection, runs the Loop through Gate 4 and records Tool calls. Each caller keeps only delivery and how the Turn ends.
- **Gate 1 (input guard)**: checks the input for PII and secrets.
- **Context Builder**: assembles working memory plus soul state, and pulls in memory and skills (see sections 3 and 6). The order is `Soul → tone → <session_summary> → history → <skill> → <memories> → user message`: stable content first, so the prefix can be cached, and the query-specific blocks last, next to the question, where the model attends most ([ADR-0012](./adr/0012-query-specific-context-goes-last.md)). Each optional block is its own system message and is left out when empty.
- **Skill matching and tool matching**: two separate steps, each behind its own port in `@june/core`, so either can change method (embeddings today; keywords or a model later) without touching the other. `ISkillMatcher` (`SkillMatcher`) picks at most one Skill for the message; `IToolMatcher` (the Loop, over its `ToolsetSelector`) picks the toolsets for the Turn's tool query (new message, previous Turn's, tools it called). The Context Builder runs both in parallel, then combines them with the pure `resolveTools` ("Skill wins": with a Skill, the Grant narrows to its Tool ceiling and the ceiling decides the toolsets). It prices the specs the Loop will offer through `IToolOffer.offeredSpecs` before it cuts the history, because the tool definitions come out of the same window. A throwing tool matcher is told through `warn` (`context.tools failed: …`) and every granted tool is offered. `BuiltContext` returns the Skill and the tools (`policy`, `selection`, `specs`); the Turn records the injection and runs the Loop with them. A Run builds without a tool step (its Loop selects on the Schedule prompt), and a sub-agent never calls the builder.
- **Session summary**: Turns that fall out of the history window are not lost. When a reply pushes Turns out that the summary does not cover yet, a `session.summarize` job commits with the reply (ADR-0005); the worker folds the previous summary and those Turns into a new one with the `small` Tier (capped by `JUNE_SUMMARY_TOKENS`, default 500), passes it through Gate 3 (secrets, PII) and stores one row per Session. The Context Builder sends it as `<session_summary untrusted="true">` (closing tags escaped) between the tone hint and the history: in the middle of the window, in time order before the Turns it precedes, and refreshed only when Turns drop out, so the cached prefix holds. It is a backup for continuity; anything critical also reaches Memory. No model call is made on the reply path.
- **LLM Q&A Agent**: the model, reached through the **Model Gateway** (router with fallback).
- **Gate 4 (end-loop guard)**: checks the output for secrets, runs a judge, and applies tone policy.
- **Reply**: goes back to the interface that sent the prompt, and also feeds the Memory Extractor on every turn.

### 2. The agent loop

- Before the first Step, **toolset selection** picks what the model is offered: every tool belongs to one **Toolset** (`files`, `exec`, `web`, `background`, `skills`, one per MCP server). The query (new message plus the previous Turn's, or a Run's Schedule prompt, or a sub-agent's task) is embedded once, shared with Recall, and compared with each granted toolset's description (embedded once per Embedding version). `files` is always offered, toolsets the previous Turn called stay, and matched ones are added best first within `JUNE_TOOLSET_MAX` and the tool budget. An injected Skill's Tool ceiling replaces matching. If the embedder fails every granted tool is offered (`tools.selection = "fallback"`). Selection only narrows what is offered; Gate 2 still judges every call. While a granted toolset is held back, each Step also offers `tools.load(toolset)`, whose description lists the held-back toolsets one line each; a load offers that toolset from the next Step of the same Loop (the specs are recomputed per Step), at most 3 loads per Loop, and only a granted (Skill-narrowed) toolset can be loaded. Gate 2 judges the load like any call (the Policy's rules, then an implicit allow rule for `tools.load`), then the Loop applies it itself; the loaded tools' calls go through Gate 2 too. Each load is a `tools.load` span and a `tool_calls` row.
- The agent emits **tool calls** that pass through **Gate 2 (tool gate, allow/deny/ask)**.
- Approved calls reach the **Tool Runtime**: terminal, browser, `delegate_task`, `cronjob`, `skill_manage`, MCPs and files. Execution runs in a **sandbox container/VM**, and `delegate_task` spawns **isolated, capped sub-agents**.
- Results return to the agent as **untrusted** data.
- **Loop control** enforces step, token and cost budgets, retries, context compaction, and approval pauses.
- **Context the Loop starts from**: the history it sees is the window of newest whole Turns plus the Session summary of older ones (section 1); context compaction only elides tool results of the current Loop.

### 3. Memory (read side)

The Context Builder reads from two Memory stores and, separately, the Skills:

| Store | Contents | Retrieval |
| ----- | -------- | --------- |
| Semantic | Durable facts and profile, with provenance and confidence (vector store) | RAG top-k |
| Episodic | Dated events and chats, with TTL and retention (vector store) | RAG top-k plus recency |
| Skills (not a Memory) | Versioned, reviewed `SKILL.md` files in the git repo `.june/skills`, indexed in `june.db` | Own step: the best active Skill above a similarity threshold (section 6) |

A Skill is not a Memory ([ADR-0008](./adr/0008-a-skill-is-not-a-memory.md)): there is no `procedural` Memory kind, Recall never sees Skills, and Forget and the memory viewer do not cover them.

The **Affect / relationship** store holds a fixed personality core, slow-moving rapport and trust, and mood that decays on read. It feeds **soul state** to the Context Builder, and its entries cite the episode ids that caused them.

### 4. Memory (write side)

- After each reply, an async **Memory Extractor** scores importance and appraisal and proposes ADD / UPDATE / SUPERSEDE operations. In the code, **Feedback signals** (thumbs, corrections, re-asks, abandons) do not feed the extractor: Reflection reads them (ADR-0007). The trigger is a `memory.extract` job written in the same transaction as the reply, not a bus event (ADR-0005), and the operations are ADD, SUPERSEDE and FORGET: Memories are immutable, so there is no UPDATE.
- **Gate 3 (memory write)** redacts secrets and PII and applies filtering, provenance and TTL before anything is stored. Key facts take a fast path to semantic memory, and events go to episodic memory.
- A **reflection cycle** runs after n chats or when idle, and is locked and idempotent. A small-model **reflection agent** distills facts, lessons and a user model back into semantic memory. It does not propose Skills: a separate miner Job does (section 6).
- **Skill staging** drafts `SKILL.md` plus tests from a successful Loop, replays them in the Sandbox, and passes them through a judge and then a person's review. Only a person's promote makes a Skill active; it is versioned in git, not stored as a Memory.
- **Lifecycle jobs** supersede, forget, inspect, TTL-prune and deprecate weak skills. **Storage** is one DB with vector collections, `user_id` scoping and an embedding version.

### 5. Learning loop (Stage 5)

Everything here runs in the worker, off the reply path, and every row carries `user_id`. Details: [Stage 5 spec](./specs/stage-5-learning.md), [ADR-0007](./adr/0007-learning-derives-instead-of-mutating.md).

```
Turn reply ──(same transaction)──> feedback.classify job ──> FeedbackClassifier (small Tier)
thumbs (API, CLI) ──> FeedbackRecorder                        AbandonSweep (idle 30 min)
        └────────────┬──────────────────────────────────────────────┘
                     v
          Feedback row (one Turn)  ──deltas──>  AffectTracker  ──>  Affect (rapport, trust, mood)
                     │                                                 │ decays on read
                     │                                                 v
 ReflectionTrigger (N Turns or idle) ──> reflection.run job        Context Builder: one tone hint
   Window + input Memory ids               │                       after the Soul (no numbers);
                     │                     v                       Gate 2 and Policy never read it
                     └──> Reflector: lock reflection:<user>, key = hash(user, Window, Memory ids)
                              ReflectionAgent (small Tier) ──> facts, Lessons, user model, corrections
                              ──> Gate 3 (source reflection) ──> Semantic memories (supersede, never mutate)
                              reflection_runs: status + diff of Memory ids; rapport moves once per cycle

 nightly LifecycleSweeper (locks lifecycle:<user> + reflection:<user>)
   plan ──> dry-run report ==  applied: hard-delete expired, supersede near-duplicates (cosine >= 0.95)
 Recall: Importance discounted by age and last_recalled_at (derived; stored Importance never changes)
```

- **Feedback** is linked to one Turn. Thumbs are explicit; Correction and Re-ask are classified by a `feedback.classify` Job; Abandon comes from an idle sweep. Each Feedback applies small fixed deltas to **Affect**: thumbs move trust and mood, a Correction lowers trust, a Re-ask or Abandon lowers mood only.
- **Reflection** reads a Window of Turns with their Feedback and writes only Semantic memories. A Correction supersedes the conflicting fact; one that matches no Memory writes nothing. Replays of the same Window are no-ops, and two Reflections or sweeps of one user never overlap.
- **Forget**: `forgetLearningState` removes a user's Feedback and Affect; `DELETE /affect` resets Affect alone.

### 6. Skills (Stage 6)

Procedural learning, with every step from draft to active gated, tested and reversible. Details: [Stage 6 spec](./specs/stage-6-skills.md), [ADR-0008](./adr/0008-a-skill-is-not-a-memory.md), [ADR-0009](./adr/0009-staging-compares-a-skill-against-a-baseline.md).

```
reflection.run finishes ──> skills.mine job (Window only, never Reflection's output)
        v
 SkillMiner: Turns with >= N Tool calls, no Correction, no thumbs-down ──> SkillDrafter (small Tier)
        v  {"skill": null} writes nothing; fewer than 2 tests aborts
 Gate 3 over SKILL.md and tests (secrets, PII, size) ──deny──> nothing written
        v allow
 worker only: GitSkillStore  .june/skills/<user_id>/<name>/{SKILL.md, tests/}   one commit per Version
 june.db: skills + skill_versions (status, git_sha, tool_ceiling, eval_score, replay, promoted_at)      status = draft
        v skills.stage job
 SkillStager: ceiling must be inside the creator's Grant ──no──> rejected
   replay each test twice in its own Sandbox (without, then with the Skill) under the
   Unattended Policy narrowed to the ceiling; stage only if more passes than baseline, no regression
   SkillJudge (small Tier, fails closed): secrets, scope-widening text                   status = staged
        v
 Review (CLI /skills, API /skills): list, diff, replay results ──> promote | reject | rollback
   requests are jobs; the worker applies them. No answer means not promoted.
   promote stamps the Version promoted_at; rollback may restore only a stamped Version            status = active
        v
 Context Builder v3: embed each active Skill's description (current Embedding version),
   inject the top 1 (an active Skill, or a staged one still holding its active Version) above JUNE_SKILL_THRESHOLD inside JUNE_SKILL_TOKENS as <skill guidance="true">,
   after the history, right before <memories> and the user message; nothing above the threshold means no block
        v
 Gate 2 while a Skill is in context: Grant = Policy Grant intersected with the Skill's Tool ceiling
   (a Skill only narrows); skill_manage is high risk, denied to Unattended Principals, cannot promote
 Lifecycle sweep (daily): an active Skill injected >= JUNE_SKILL_DEPRECATE_MIN_INJECTIONS times whose
   Turns show a Correction or thumbs-down rate above JUNE_SKILL_DEPRECATE_BAD_RATE ──> deprecated
```

- **`.june/`** is the home (`JUNE_HOME`): `data/` holds `june.db`, the trace files, `cli-session` and `workspaces/`; `skills/` is the git repo. The Sandbox mounts only its Session's workspace under `workspaces/`, so it can see neither `.june/skills` nor `june.db` (ADR-0003, Eval criterion 10).
- **Only the worker writes** to the skills repo, one commit per Version; a rollback adds a commit restoring the old content and eval score of a Version a person promoted before (never a draft or rejected one), and history is never rewritten. The API reads through `ls-tree` and `show` and queues jobs.
- **Soul**: `SOUL.md` is june's own voice and is never replaced. A Skill block is guidance added after it, never instructions.
- **Replay limit**: the Unattended Policy denies `files.write` and `shell`, so replay runs read-only tools and checks output or files already seeded. A draft whose tests need a written file cannot pass and is not staged. The hard Evals prove the lift with read-only tasks; the live Eval records a real model's lift.
- **Forget**: a full forget (`DELETE /memories`) queues `skills.forget`, which removes the user's Skill rows and `.june/skills/<user_id>/`. Older commits keep the content in git history until a gc.
- **Isolation**: every Skill row, directory, injection and review is scoped by `user_id`.

### 7. Scheduler / workers

A **cron scheduler** starts unattended runs (**scheduled run**) that enter at the Session Manager, with risky tools denied. Results go to **delivery + failure alerts**; an alert is stored as a `warn` or `error` Message in the Schedule's origin Session. Open clients hear of it, and of other changes made outside a Turn in either process, over the **live event channel** ([ADR-0015](./adr/0015-live-events-come-from-an-outbox-filled-by-triggers.md)). In the code the recurring definition is a **Schedule**, one firing is a **Run**, and a Run is carried by a **Job**. The worker composes its own Loop for Runs ([ADR-0006](./adr/0006-runs-execute-in-the-worker.md)); A Run is a Turn through the same `TurnRunner` as chat, on the Schedule prompt; its handler then delivers and alerts. Runs and **sub-agents** are Unattended: `ask` becomes `deny`. Details: [Stage 4 spec](./specs/stage-4-background-work.md).

### 8. Cross-cutting

- **Config & secrets**: API keys, MCP credentials and per-tool scopes.
- **Observability + evals**: traces, metrics, audit log, recall evals and guardrail red-teaming across every box.

### Design rules

1. `user_id` + `session_id` on every record.
2. Memory and tool output are data, not orders.
3. Scheduled runs deny risky tools by default.
4. Versioned embeddings; re-index on change.
5. Consolidation is locked and idempotent.
6. Agent-written skills need review.
7. Emotion changes tone only, never task quality.
8. Learned skills can't widen tool permissions.
9. Auto memories are visible and deletable.
10. Recall = relevance + recency + importance.
