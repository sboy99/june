# Improvement spec: Separate matchers and edge order

Not a Stage. A follow-up to the [context engineering spec](./improvement-context-engineering.md), settled in a design interview against the reference [Context Engineering: Windows, Budgets, Memory, and Retrieval](https://aiengineeringfromscratch.com/learn/llm-engineering/context-engineering).
Vocabulary follows [GLOSSARY.md](../../GLOSSARY.md) (Turn, Loop, Step, Skill, Tool ceiling, Grant, Policy, Toolset, Memory, Recall, Run).

## Goal

Skill matching and tool matching are two separate steps, each behind its own interface, so either can change method (embeddings today; keywords or a model later) without touching the other. The Context Builder reads as the reference for what fills the window and why. Inside the `<memories>` block, the strongest Memories sit at the edges and the weakest in the middle.

## Non-goals

- No change to which Skill is injected, which toolsets are selected, or who may call what. Issue A is a pure refactor.
- Tool specs stay in the request's `tools` field, built by the Loop for each Step. The builder lays out no tool slot.
- No reordering of history (chronological), the Skill (one item) or tool specs (kept sorted for prompt caching).
- No repeating the Session summary at the end of the window.

## How it works today

| Area | Today | Problem |
| ---- | ----- | ------- |
| Tool selection | `turn.ts` calls `loop.selectTools` before `context.build`. The builder learns the tool cost through a `toolTokens(skill)` callback called from its Skill section, and reports the Skill back through `onSkill` | Tool matching has no step of its own; it is spread across `turn.ts`, a callback and the Skill section |
| "Skill wins" | `selectionFor` / `policyFor` in `turn.ts` | Rule lives in the app, not next to the matchers |
| Tool budget | `withToolTokens` patches `budget.tokens.tools` in `turn.ts`; `maxOfferTokens` in `turn.ts` | The builder's budget is incomplete |
| Memory order | Best first inside `<memories>` | The second- and third-best sit in the block's middle; the weakest is the line next to the question |

## Lifecycle (for reference)

The context is built **once per Turn**. The Loop then runs Steps (model calls) on those messages, appending tool calls and results; `ContextCompactor` trims if they outgrow the window. The Loop rebuilds the spec list before each Step from the same selection; it changes only through `tools.load`. A Run also builds once. A sub-agent never calls the builder; the Loop selects its tools from the delegated task.

## Decisions

| # | Decision |
| - | -------- |
| 1 | **Two ports in `@june/core`.** `ISkillMatcher.match(userId, text) → MatchedSkill \| null` and `IToolMatcher.select(policy, query, scope) → ToolSelection`. `SkillMatch` and `MatchedSkill` move to core; `src/context` re-exports them. |
| 2 | **The Loop owns tool matching.** The Loop implements `IToolMatcher` (`ToolsetSelector` stays in `src/loop` as the embedding implementation). Turns, Runs and sub-agents keep one selector. |
| 3 | **The builder calls it on its own line.** `ContextBuilder` takes `skillMatcher: ISkillMatcher`, `toolMatcher: IToolMatcher` and `toolOffer: Pick<IToolOffer, "offeredSpecs">`. `build()` runs `matchSkill` and `matchTools` in parallel, each a private method that knows nothing of the other. It needs the tool cost before cutting the history, which is why it asks. |
| 4 | **"Skill wins" is a pure combine step.** `resolveTools(policy, selection, skill) → { policy, selection }` in `src/context/resolve-tools.ts`: with a Skill, the Grant narrows to its Tool ceiling and the selection becomes `SKILL_TOOLS`. Replaces `selectionFor` and `policyFor` in `turn.ts`. |
| 5 | **Results, not callbacks.** `onSkill`, `toolTokens` and `maxToolTokens` leave `ContextTurn`; it gains `policy` and `toolQuery`. `BuiltContext` gains `skill?: SkillMatch` and `tools: { policy, selection, specs }`. The builder fills `budget.tokens.tools` and the held-back tool tokens, and works out the max-offer tokens itself. `turn.ts` passes `tools.policy` and `tools.selection` to `loop.run`. Building the tool query (previous message, called tools) stays in `turn.ts`. |
| 6 | **Fail open.** A throwing tool matcher is told through `warn` as `context.tools failed: …` and gives `{ mode: "fallback", toolsets: null }`: every granted tool (context engineering decision 7.7). |
| 7 | **Duplication on purpose.** The two matchers share only core helpers (`cosineSimilarity`, `embeddingCacheKey`). Each keeps its own description-vector cache so they can diverge. |
| 8 | **Edge order for Memories.** A pure, generic `edgeOrder(items, score)` in core: sorted by score, even ranks go to the front in order, odd ranks to the back reversed. Best first, second-best last, weakest in the centre (A .95, B .60, C .20, D .80, E .50 → A, B, C, E, D). Two or fewer items are returned best first. |
| 9 | **Select by rank, arrange last.** Recall keeps each hit's fused relevance through to `memoryBlock`. The relevance floor, the history-window dedupe and the greedy token fit still take Memories best first; only the final list is put in edge order before it is wrapped. Which Memories are sent, and the tokens, do not change. |
| 10 | **The builder as the reference.** One ordered layout in `context-builder.ts`: each slot (Soul, tone, session summary, history, Skill, Memories, user message) names its attention zone (start, middle, end) and why it sits there. |
| 11 | **ADR-0013** `ranked-blocks-use-edge-order.md`, linked from ADR-0012: ADR-0012 orders the blocks; ADR-0013 orders items inside a ranked block. Cites Liu et al. 2023 and the lesson. Records why tool specs, history and the Skill are exempt, why the Session summary is not repeated, and the alternative to compare live: ascending (best Memory last, next to the question), since the block already sits in the high-attention tail. |

## Deliverables

### A. Separate Skill matching and tool matching (`src/core`, `src/context`, `src/loop`, `apps/api`)
Decisions 1–7. Tests: `resolveTools` unit test; `context-builder-tools.test.ts` (tool tokens in the budget, Skill wins, fallback on a throw, each matcher swappable with a fake); existing Turn and builder tests pass unchanged in behaviour.

### B. Edge order inside `<memories>` (`src/core`, `src/context`, `docs/adr`)
Decisions 8–11. Tests: `edgeOrder` unit test with the lesson's example; builder test and hard eval pinning the Memory order in the sent messages. The live golden set is run before and after; scores go in `last-context-score.json`.

### Docs
`docs/architecture.md` (context and loop entries) and `docs/diagram.md` section 1 ride with A; ADR-0013 rides with B.

## Found during the interview (separate issue)

`run-job-handler.ts:261` builds a Run's context without `onSkill`: a Run can get a `<skill>` block while its Grant is never narrowed to that Skill's Tool ceiling. Out of scope for A, which stays behaviour-preserving.

## Ticket split (stacked PRs)

1. #203 A: separate matchers (based on `main`)
2. #204 B: edge order (stacked on A)
3. #205 Runs ignore the Skill's Tool ceiling (bug; independent)
