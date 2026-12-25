import type {
  ContextBudget,
  ContextWindow,
  Envelope,
  IMemoryReader,
  ISessionSummaryReader,
  ISkillMatcher,
  IToneSource,
  IToolMatcher,
  IToolOffer,
  ITraceSpan,
  ModelMessage,
  NarrowToCeiling,
  Policy,
  SkillMatch,
  ToolQuery,
} from "@june/core";

import type { BuiltTools } from "../offer-tools.ts";
import type { SoulProvider } from "../soul-provider.ts";

export interface MemoryContext {
  readonly reader: IMemoryReader;
  /** Token budget for the `<memories>` block (`JUNE_MEMORY_TOKENS`). */
  readonly tokens: number;
  /**
   * Relevance floor (`JUNE_MEMORY_MIN_RELEVANCE`): a hit whose fused relevance is below it is not
   * sent, even with budget left, unless it is a stand-in. 0 (the default here) sends every hit that fits.
   */
  readonly minRelevance?: number;
}

/** The Turn the context is built for: who is asking, the span Recall nests under, and the Policy its tools come from. */
export interface ContextTurn {
  readonly envelope: Envelope;
  readonly parent?: ITraceSpan;
  /** The Policy the Loop's tools are offered under. Omit for no tool step (a Run: its Loop selects on its own). */
  readonly policy?: Policy;
  /** What tool matching matches on (the new message, the previous Turn's, the tools it called). Default: the new message. */
  readonly toolQuery?: ToolQuery;
  /** The span `tools.select` nests under. Default: `parent`. */
  readonly toolsParent?: ITraceSpan;
}

/** The messages to send, what each component costs, the window they were cut for, and what was matched. */
export interface BuiltContext {
  readonly messages: readonly ModelMessage[];
  /** Every component, the offered tool definitions included, so the total is what the first Step sends. */
  readonly budget: ContextBudget;
  readonly window: ContextWindow;
  /** Tokens the Session summary and the history had together: what `window − reserve` left after everything else. */
  readonly historyBudget: number;
  /**
   * The smallest summary-and-history budget the next Turn can get: `window − reserve` less the
   * Soul and every other block at its cap. The Session summary trigger sizes its window by it, so
   * any Turn the next context drops is already summarized (overlap is possible, a gap is not).
   */
  readonly nextHistoryBudget: number;
  /** The Skill injected, if any: the Turn records it. */
  readonly skill?: SkillMatch;
  /** The Policy, selection and first-Step specs the Loop runs with. Present when the Turn gave a Policy and the builder has a tool offer. */
  readonly tools?: BuiltTools;
}

/**
 * Upper bounds on blocks the next Turn may carry that this Turn cannot see. They size the smallest
 * history budget the next Turn can get, so a Turn it drops is summarized in advance.
 */
export interface NextTurnCaps {
  /** The longest new message Gate 1 lets through. */
  readonly userMessageTokens: number;
  /** The longest tone hint. */
  readonly toneTokens: number;
  /** The `<skill>` block budget (`JUNE_SKILL_TOKENS`). */
  readonly skillTokens: number;
}

export interface ContextBuilderDeps {
  readonly soul: SoulProvider;
  readonly window: ContextWindow;
  /** Recall. Omit (or build without a Turn) for no Memories. */
  readonly memory?: MemoryContext | undefined;
  readonly tone?: IToneSource | undefined;
  /** Skill matching. Omit for a builder that never injects a Skill. */
  readonly skillMatcher?: ISkillMatcher | undefined;
  /** Tool matching (the Loop). Omit to offer every granted tool. */
  readonly toolMatcher?: IToolMatcher | undefined;
  /** Prices the tool definitions the Loop will offer. Omit, with `narrowToCeiling`, for a builder with no tool step. */
  readonly toolOffer?: Pick<IToolOffer, "offeredSpecs"> | undefined;
  /** `narrowToCeiling` from `src/guard`; injected because a module imports only core. */
  readonly narrowToCeiling?: NarrowToCeiling | undefined;
  /** The Session summary of the Turns that fell out of the window. Omit for a builder that never sends one. */
  readonly summaries?: ISessionSummaryReader | undefined;
  /** Omit to size the next Turn by this Turn's blocks (tests). */
  readonly nextTurnCaps?: NextTurnCaps | undefined;
  /** Told when an optional block (summary, Skill, tone, tools) fails and the Turn goes on without it. */
  readonly warn?: ((message: string) => void) | undefined;
}
