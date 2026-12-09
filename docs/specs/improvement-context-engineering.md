# Improvement spec: Context engineering

Not a Stage. An improvement to the Context Builder (`src/context`) and the Loop (`src/loop`) that already exist, settled in a design interview against the reference [Context Engineering: Windows, Budgets, Memory, and Retrieval](https://github.com/rohitg00/ai-engineering-from-scratch/blob/main/phases/11-llm-engineering/05-context-engineering/docs/en.md).
Vocabulary follows [GLOSSARY.md](../../GLOSSARY.md) (Turn, Loop, Step, Soul, Memory, Recall, Skill, Tool ceiling, Grant, Policy, Gate, Tier, Job, Embedding version, Unattended). Builds on [Stage 2](./stage-2-agent-loop.md), [Stage 3](./stage-3-memory.md) and [Stage 6](./stage-6-skills.md).

## Goal

Every token in the window earns its place. june measures what fills the context, reserves room for the reply, puts the query-specific blocks where the model attends most, stops sending weak or duplicate Memories, keeps a summary of the Turns that fall out of the window, and offers only the toolsets a Turn needs.

## Non-goals

No exact tokenizer (the chars/4 rule in `estimateTokens` stays). No few-shot examples (Skills cover procedure). No change to who may call what: the Grant, the Skill's Tool ceiling and Gate 2 stay the only permission checks. Tool selection only narrows what is *offered*. No model call on the reply path for summarization or tool selection.

## Where june stands today

| Area | Today | Gap |
| ---- | ----- | --- |
| Order | Soul, tone, `<skill>`, `<memories>`, history, user message (`context-builder.ts`) | Query-specific blocks sit in the low-attention middle once history is long, and change every Turn ahead of the history, which defeats prompt caching |
| Window | `CONTEXT_WINDOW_TOKENS = 32_000` for every model; no `max_tokens` from the Loop | No generation reserve; window ignores the Tier's model |
| Budget | Memory 800, Skill and tone taken out of history 8000 | Soul and tool definitions are never counted; no report |
| History | Newest whole Turns within budget; older Turns dropped | Nothing of the dropped Turns remains except what extraction kept |
| Recall | Top 10 always considered | No relevance floor; Memories can repeat Turns already in the history window |
| Tools | Every tool the Grant allows, fixed per Loop (`offered-tools.ts`) | MCP servers add tools without bound; every Turn pays for all of them |

## Decisions settled in the design interview

| # | Decision |
| - | -------- |
| 1 | **Measure first.** One `ContextBudget` report per Turn: estimated tokens for Soul, tone, session summary, history, Skill, Memories, tools, user message, and the total against the window. Recorded as `context.tokens.<component>` attributes on the `context.build` span and as a `context.tokens` histogram by component. Every later change is judged by it. |
| 2 | **Order.** `Soul → tone → <session_summary> → history → <skill> → <memories> → user message`. Stable content first (cacheable prefix), query-specific blocks at the high-attention end. The blocks stay system messages placed just before the user message. A test pins the order. |
| 3 | **Window and reserve per Tier.** Each Tier (`main`, `small`, fallback) gets a window and an output reserve (`JUNE_LLM_OUTPUT_RESERVE_TOKENS`, default 4 000) sent as `max_tokens`. The history budget and the compaction limit derive from `window − reserve − soul − tools` instead of fixed numbers. `CONTEXT_WINDOW_TOKENS` goes. |
| 3.1 | **Where the window comes from.** Resolved per model, first hit wins: `JUNE_LLM_WINDOW_TOKENS_<TIER>` override, then a checked-in model-info table keyed by model name, then a conservative 32 000 with a warning logged once per unknown model. The table replaces `DEFAULT_MODEL_PRICES`: one entry per model holds `windowTokens`, `inputPerMillion` and `outputPerMillion`. No provider lookup at startup (OpenAI-compatible APIs have no standard field for it). |
| 3.2 | **Fallback-safe window.** The breaker can switch a request to the Fallback model after the context is built, so each Tier budgets against the smaller of its own model's window and the Fallback model's window. |
| 3.3 | **Validated at startup.** `validateStartup` fails with a `ConfigError` when a resolved window is smaller than `reserve + Soul + pinned toolset + 2 000` tokens of minimum history. |
| 4 | **Session summary.** A `session.summarize:<sessionId>:<turnId>` Job, committed with the reply in the same transaction (ADR-0005), runs only when that reply pushes Turns out of the history window. It folds the previous summary and the newly dropped Turns into a new one with the `small` Tier, capped by `JUNE_SUMMARY_TOKENS` (default 500). The text passes Gate 3 redaction (secrets, PII) before it is stored, one row per Session. The Context Builder places it between the tone hint and the history as `<session_summary untrusted="true">`, closing tags escaped. Placed there it sits in the middle of the window (it is a backup for continuity; anything critical also reaches Memory) and in chronological order before the Turns it precedes, and it breaks the cached prefix only when it is refreshed. The conversation user-data source exports and deletes it. |
| 5 | **Relevance floor.** `JUNE_MEMORY_MIN_RELEVANCE`: a Memory whose fused relevance is below it is not sent, even with budget left. Default set from the recall evals, not guessed. |
| 6 | **No duplicates.** A Memory whose Provenance Turn id is in the history window is not sent. |
| 7.1 | **Tool selection by intent: embeddings.** Each toolset's description is embedded with the current Embedding version (cached per version, like `SkillMatcher`); the query is embedded once per Turn and shared with Recall. No model call. |
| 7.2 | **Toolsets, not tools.** Every tool belongs to one toolset: `files` (list, read, write), `exec` (shell), `web` (browser), `background` (cronjob, delegate_task), `skills` (skill_manage), and one toolset per MCP server. Selection includes or excludes whole toolsets. |
| 7.3 | **Pinned core.** `files` is always offered. `exec` is not pinned: shell is the riskiest tool and must match. |
| 7.4 | **Escape hatch.** While any granted toolset is held back, the Loop offers `tools.load(toolset)`, whose description lists the held-back toolset names and one line each. Loading adds that toolset's specs from the next Step on. It can only offer what the Grant (narrowed by a Skill's ceiling) allows; Gate 2 still judges every call. The offered list may therefore change between Steps of one Loop. |
| 7.5 | **Query.** Matched text is the new user message plus the previous Turn's user message; toolsets the previous Turn actually called stay offered. |
| 7.6 | **Skill wins.** With a Skill injected, the offered toolsets are those of the Skill's Tool ceiling, intersected with the Grant; no matching that Turn. |
| 7.7 | **Fail open to the Grant.** Embedder down or selection error: offer every granted tool, as today, and mark `tools.selection = "fallback"` on the span. Selection saves tokens; it is never a security control. |
| 7.8 | **Every Loop.** Chat Turns, scheduled Runs (matched on the Schedule prompt) and sub-agents (matched on the delegated task) use the same selector, built in `createLoop`. |

## Proposed defaults (confirm or change during review)

Not yet grilled; each is a config value with a default, so changing it later is cheap.

| Item | Default |
| ---- | ------- |
| Selection threshold | `JUNE_TOOLSET_THRESHOLD` cosine 0.30; toolsets above it, best first |
| Toolset cap | `JUNE_TOOLSET_MAX` 3 matched toolsets besides the pinned core |
| Tool budget | `JUNE_TOOL_TOKENS` 15 % of the Tier window; toolsets added best first until it is spent; a pinned toolset always fits |
| Caching | Offered specs sorted by toolset then name so an unchanged set gives an identical prefix; a `tools.load` changes the prefix only from that Step on |
| `tools.load` per Loop | At most 3 loads, then the tool is no longer offered |

## Deliverables

### D1. Context budget report (`src/context`, `src/core`, `src/obs`)
`ContextBudget` value (components and totals, pure), filled by `ContextBuilder.build` and the Loop's tool specs; span attributes and histogram.

### D2. Window and reserve per Tier (`src/config`, `src/gateway`, `src/loop`, `apps/*`)
Model-info table (window and prices) replacing `DEFAULT_MODEL_PRICES`, env override per Tier, warn-once default; window = min(Tier model, Fallback model); reserve config; `max_tokens` on every Loop request; derived history and compaction budgets; startup validation; remove `CONTEXT_WINDOW_TOKENS`.

### D3. Reorder (`src/context`)
New order from decision 2; order test; ADR recording why query-specific blocks go last.

### D4. Relevance floor and no duplicates (`src/context`, `src/memory`, `src/config`)
Decisions 5 and 6. Recall exposes the fused relevance with each hit.

### D5. Session summary (`src/core`, `src/store`, `src/session`, `src/context`, `apps/worker`, `apps/api`, `prompts/session-summary.md`)
Migration for `session_summaries` (`user_id`, `session_id`, `through_turn_id`, `content`); Job, handler, prompt, Gate 3 redaction, Context Builder block, user-data source.

### D6. Toolsets and selection (`src/core`, `src/tools`, `src/loop`, `apps/api/shared/loop.ts`)
`toolset` on `ITool` (MCP tools take their server name); `ToolsetSelector` (embeds descriptions, matches, pinned core, previous-Turn carry-over, Skill ceiling, fail open); used by `createLoop` for Turns, Runs and sub-agents.

### D7. `tools.load` (`src/tools`, `src/loop`)
Meta tool, offered specs per Step instead of per Loop, load cap.

### D8. Docs
`docs/architecture.md` (context, loop, tools entries), `docs/diagram.md` section 1 and 2, GLOSSARY (Toolset, Session summary, Context budget).

## Exit criteria (hard Evals with `FakeModelGateway` and `FakeEmbedder`, added with their slice)

1. Every Turn's `context.build` span carries a token count for each component, and their sum equals the estimate of the messages and specs actually sent.
2. Every model request from a Loop carries `max_tokens` equal to the Tier reserve, and the estimated input never exceeds `window − reserve`, where window is the smaller of the Tier model's and the Fallback model's. An env override beats the table; an unknown model gets 32 000 and one warning; a window too small for reserve, Soul, pinned toolset and minimum history fails startup.
3. The messages sent follow decision 2's order, with and without each optional block.
4. A Memory below the floor, or whose Turn is in the history window, never reaches the model; one above the floor from an older Turn does.
5. After a conversation longer than the history window, the next Turn's context holds a `<session_summary>` covering the dropped Turns; a secret or email in a dropped Turn appears in no summary row, span or log; a closing tag cannot end the block; a full user delete leaves no summary row.
6. A query about files offers only `files`; a query about the web offers `files` and `web`; an MCP server's tools are offered together or not at all; a Skill's ceiling overrides matching; with the embedder down every granted tool is offered.
7. A toolset outside the Grant is never offered, matched or loadable; `tools.load` of a held-back toolset offers it from the next Step; a fourth load is refused.
8. Scheduled Runs and sub-agents get selected toolsets; `ask` still becomes `deny` for them.

Live: the golden set and task suite are run before D3 and after D3 and D6; scores go in `last-context-score.json`. The task suite also records tool recall (the tool a task needed was offered without `tools.load`).

## Ticket split (one issue each; stacked PRs, each based on the previous)

1. D1 budget report
2. D2 window and reserve per Tier
3. D3 reorder
4. D4 relevance floor and no duplicates (two issues, one PR)
5. D5 session summary
6. D6 toolsets and selection
7. D7 `tools.load`

D8 docs ride with the slice that changes them.
