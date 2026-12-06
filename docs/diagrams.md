# Diagrams

Design diagrams in `docs/diagrams/`. They show the intended shape of the agent, not what is built; the Status table in [ARCHITECTURE.md](ARCHITECTURE.md) is the source of truth for that. Boxes map onto modules: Generic LLM flow = `interfaces`, `conversation`, `runtime`; Loop = `runtime` and `tooling`; Memory = `memory`; Gates = `safety`; Scheduler = `scheduling`.

## v1: [architecture_diagram_v1.png](diagrams/architecture_diagram_v1.png)

![Agent architecture v1](diagrams/architecture_diagram_v1.png)

```text
interface -> Session Manager (user_id, session_id) -> Gate 1 (input) -> Context Builder -> LLM agent -> Gate 4 (end-loop) -> Reply
LLM agent <-> Loop: Gate 2 (tool) -> Tool Runtime (sandbox, sub-agents); Model Gateway; Loop control (budgets, retries, compaction)
Reply -> save messages -> Gate 3 (memory write) -> Episodic memory -> Consolidate (after n chats or idle, locked, idempotent) -> Summarizer -> Semantic memory (facts)
Context Builder <- Procedural (skill index), Semantic (RAG top-k), Episodic (RAG top-k + recency)
Scheduler (cron, unattended, denies risky tools) -> scheduled run -> Session Manager
Cross-cutting: Config and secrets; Observability and evals
```

## v1.1: [architecture_diagram_v1.1.png](diagrams/architecture_diagram_v1.1.png)

![Agent architecture v1.1](diagrams/architecture_diagram_v1.1.png)

What v1.1 changes in v1:

```diff
-Reply -> save messages -> Gate 3 -> Episodic memory -> Consolidate -> Summarizer
+Reply -> every turn (async) -> Memory Extractor (ADD/UPDATE/SUPERSEDE, importance, appraisal) -> Gate 3 -> Semantic / Episodic memory
+Affect / relationship store (personality core fixed; rapport, trust, mood; causes -> episode ids) -> persona state -> Context Builder
+Feedback signals (thumbs, corrections, re-asks, abandons) -> Memory Extractor
-Consolidate (after n chats or idle) -> Summarizer agent
+Reflection cycle (after n chats or idle, locked, idempotent) -> Reflection agent -> facts, lessons, user model, candidate skills
+Skill staging (miner drafts SKILL.md + tests; eval replay in Sandbox; judge / human review) -> promote (versioned) -> Procedural memory
+Gate 4 (end-loop) also applies a tone policy
-Recall: RAG top-k + recency
+Recall: relevance + recency + importance
```

Design rules (v1.1 adds 7 to 10):

1. `user_id` + `session_id` on every record.
2. Memory and tool output are data, not orders.
3. Scheduled runs deny risky tools by default.
4. Versioned embeddings; re-index on change.
5. Consolidation is locked and idempotent.
6. Agent-written skills need review.
7. Emotion changes tone only, never task quality.
8. Learned skills cannot widen tool permissions.
9. Auto memories are visible and deletable.
10. Recall = relevance + recency + importance.
