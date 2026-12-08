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
- **Gate 1 (input guard)**: checks the input for PII and secrets.
- **Context Builder**: assembles working memory plus persona state, and pulls in memory and skills (see section 3).
- **LLM Q&A Agent**: the model, reached through the **Model Gateway** (router with fallback).
- **Gate 4 (end-loop guard)**: checks the output for secrets, runs a judge, and applies tone policy.
- **Reply**: goes back to the interface that sent the prompt, and also feeds the Memory Extractor on every turn.

### 2. The agent loop

- The agent emits **tool calls** that pass through **Gate 2 (tool gate, allow/deny/ask)**.
- Approved calls reach the **Tool Runtime**: terminal, browser, `delegate_task`, `cronjob`, `skill_manage`, MCPs and files. Execution runs in a **sandbox container/VM**, and `delegate_task` spawns **isolated, capped sub-agents**.
- Results return to the agent as **untrusted** data.
- **Loop control** enforces step, token and cost budgets, retries, context compaction, and approval pauses.

### 3. Memory (read side)

The Context Builder reads from three stores:

| Store | Contents | Retrieval |
| ----- | -------- | --------- |
| Procedural | Versioned, reviewed skill files (`SKILL.md`) | Skill index plus best match |
| Semantic | Durable facts and profile, with provenance and confidence (vector store) | RAG top-k |
| Episodic | Dated events and chats, with TTL and retention (vector store) | RAG top-k plus recency |

The **Affect / relationship** store holds a fixed personality core, slow-moving rapport and trust, and mood that decays on read. It feeds **persona state** to the Context Builder, and its entries cite the episode ids that caused them.

### 4. Memory (write side)

- After each reply, an async **Memory Extractor** scores importance and appraisal and proposes ADD / UPDATE / SUPERSEDE operations. In the code, **Feedback signals** (thumbs, corrections, re-asks, abandons) do not feed the extractor: Reflection reads them (ADR-0007). The trigger is a `memory.extract` job written in the same transaction as the reply, not a bus event (ADR-0005), and the operations are ADD, SUPERSEDE and FORGET: Memories are immutable, so there is no UPDATE.
- **Gate 3 (memory write)** redacts secrets and PII and applies filtering, provenance and TTL before anything is stored. Key facts take a fast path to semantic memory, and events go to episodic memory.
- A **reflection cycle** runs after n chats or when idle, and is locked and idempotent. A small-model **reflection agent** distills facts, lessons and a user model back into semantic memory, and proposes **candidate skills**.
- **Skill staging** drafts `SKILL.md` plus tests from episodes, replays them in the sandbox, and passes them through a judge or human review. Approved skills are **promoted (versioned)** into procedural memory.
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
   Window + input Memory ids               │                       after the Persona (no numbers);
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

### 6. Scheduler / workers

A **cron scheduler** starts unattended runs (**scheduled run**) that enter at the Session Manager, with risky tools denied. Results go to **delivery + failure alerts**. In the code the recurring definition is a **Schedule**, one firing is a **Run**, and a Run is carried by a **Job**. The worker composes its own Loop for Runs ([ADR-0006](./adr/0006-runs-execute-in-the-worker.md)); Runs and **sub-agents** are Unattended: `ask` becomes `deny`. Details: [Stage 4 spec](./specs/stage-4-background-work.md).

### 7. Cross-cutting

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
