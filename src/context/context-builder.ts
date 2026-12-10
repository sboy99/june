import {
  ALL_TOOLS,
  contextBudget,
  edgeOrder,
  estimateTokens,
  inputBudgetTokens,
  safeErrorText,
  selectHistoryWindow,
  sessionSummaryBlock,
} from "@june/core";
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
  MatchedSkill,
  Memory,
  MemoryHit,
  Message,
  ModelMessage,
  NarrowToCeiling,
  Policy,
  SkillMatch,
  ToolQuery,
  ToolSelection,
} from "@june/core";

import { type BuiltTools, type OfferedTools, offerTools } from "./offer-tools.ts";
import type { SoulProvider } from "./soul-provider.ts";

export type { MatchedSkill, SkillMatch } from "@june/core";
export type { SkillContext } from "./skill-matcher.ts";
export { SkillMatcher } from "./skill-matcher.ts";
export type { BuiltTools } from "./offer-tools.ts";

/** How many Memories one Recall asks for; the token budget decides how many are sent. */
export const RECALL_LIMIT = 10;
const OPEN_TAG = '<memories untrusted="true">';
const CLOSE_TAG = "</memories>";
const CLOSING_TAG = /<\/\s*memories/gi;
const ISO_DATE_LENGTH = 10;
/** A tool matcher that throws offers every granted tool (context engineering decision 7.7). */
const TOOLS_FALLBACK: ToolSelection = { mode: "fallback", toolsets: null };

export interface MemoryContext {
  readonly reader: IMemoryReader;
  /** Token budget for the `<memories>` block (`JUNE_MEMORY_TOKENS`). */
  readonly tokens: number;
  /**
   * Relevance floor (`JUNE_MEMORY_MIN_RELEVANCE`): a hit whose fused relevance is below it is not
   * sent, even with budget left. 0 (the default here) sends every hit that fits.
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

/** One line per Memory; a closing tag is escaped and newlines flattened so content cannot leave the block. */
function memoryLine(m: Memory): string {
  const content = m.content.replace(CLOSING_TAG, "&lt;/memories").replace(/[\r\n]+/g, " ");
  return `- [${m.kind}, ${m.createdAt.slice(0, ISO_DATE_LENGTH)}] ${content}`;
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

const tokensOf = (text: string | null): number => (text ? estimateTokens(text) : 0);

const wrapBlock = (lines: readonly string[]): string => [OPEN_TAG, ...lines, CLOSE_TAG].join("\n");

/**
 * The best-ranked Memories whose block fits `tokens`; one that does not fit is skipped. Selection
 * takes the hits best first; only the ones chosen are then put in edge order (best first,
 * second-best last, weakest in the middle) so the same Memories, and tokens, are sent. Null when none fit.
 */
function memoryBlock(hits: readonly MemoryHit[], tokens: number): string | null {
  let chosen: readonly MemoryHit[] = [];
  for (const hit of hits) {
    const candidate = [...chosen, hit];
    if (estimateTokens(wrapBlock(candidate.map((h) => memoryLine(h.memory)))) <= tokens)
      chosen = candidate;
  }
  if (chosen.length === 0) return null;
  return wrapBlock(edgeOrder(chosen, (h) => h.relevance).map((h) => memoryLine(h.memory)));
}

/**
 * Drops Memories extracted from a Turn in the history window: the model already sees that Turn.
 * A Turn's id is its user message's id; Memories with no Turn id (Reflection, user-stated) stay.
 */
function outsideWindow(hits: readonly MemoryHit[], kept: readonly Message[]): readonly MemoryHit[] {
  const inWindow = new Set(kept.filter((m) => m.role === "user").map((m) => m.id));
  return hits.filter(
    ({ memory }) => memory.provenance.turnId === null || !inWindow.has(memory.provenance.turnId),
  );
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

/** What the Turn's lookups found; each is absent when its source is off or failed. */
interface Found {
  readonly recalled: readonly MemoryHit[];
  readonly hint: string | null;
  readonly skill: MatchedSkill | null;
  readonly summary: string | null;
  readonly tools: OfferedTools | null;
}

const NOTHING_FOUND: Found = { recalled: [], hint: null, skill: null, summary: null, tools: null };

const systemMessage = (content: string | null): readonly ModelMessage[] =>
  content ? [{ role: "system", content }] : [];

/**
 * The layout of the model context, in order (ADR-0012, ADR-0013). Each slot names where a model
 * attends (start, middle, end of the context) and why the slot sits there:
 *
 * 1. Soul: start. Stable, so the provider's prompt cache can match the prefix; the persona is read first.
 * 2. Tone hint: start. Changes slowly; still part of the cacheable prefix.
 * 3. `<session_summary>`: start/middle. Changes only when refreshed; read in order before the Turns it precedes.
 * 4. History: middle. Chronological and grows by appending, so the prefix stays cacheable. The middle is
 *    where attention is lowest, but the Turns cannot be reordered, and the Session summary is not repeated.
 * 5. `<skill>`: end. Chosen for this message; one item, so there is no inner order.
 * 6. `<memories>`: end. Chosen for this message; ranked, so inside the block the best Memory is
 *    first, the second-best last and the weakest in the middle (edge order, ADR-0013).
 * 7. New user message: end. The question, with the most attention.
 *
 * Each optional block is its own system message and is left out when empty. Without `memory` (or without a Turn) there is no Recall.
 * Skill matching and tool matching are separate steps; "Skill wins" combines them after both.
 */
export class ContextBuilder {
  constructor(private readonly deps: ContextBuilderDeps) {}

  /**
   * Recalls once with the new message. The history budget is what is left of `window − reserve`
   * after the Soul, the tool definitions, every block and the new message; the history window
   * (newest whole Turns) is cut to it. The new message is always sent.
   */
  async build(
    history: readonly Message[],
    userMessage: string,
    turn?: ContextTurn,
  ): Promise<BuiltContext> {
    const found = turn ? await this.lookUp(userMessage, turn) : NOTHING_FOUND;
    return this.assemble(history, userMessage, found);
  }

  /** Recall, tone, Skill and tool matching (in parallel: neither knows the other), then the Session summary. */
  private async lookUp(text: string, turn: ContextTurn): Promise<Found> {
    const recalled = await this.recallMemories(text, turn);
    const hint = await this.toneHint(turn.envelope.userId);
    const [skill, selection] = await Promise.all([
      this.matchSkill(text, turn),
      this.matchTools(text, turn),
    ]);
    const summary = await this.sessionSummary(turn.envelope);
    return { recalled, hint, skill, summary, tools: this.offer(turn, selection, skill?.match) };
  }

  /** The tools the Loop will offer once "Skill wins" is applied; null without a tool step. */
  private offer(
    turn: ContextTurn,
    selection: ToolSelection | null,
    skill: SkillMatch | undefined,
  ): OfferedTools | null {
    const { toolOffer, narrowToCeiling } = this.deps;
    if (!selection || !turn.policy || !toolOffer || !narrowToCeiling) return null;
    return offerTools(toolOffer, narrowToCeiling, turn.policy, selection, skill);
  }

  private assemble(history: readonly Message[], userMessage: string, found: Found): BuiltContext {
    const { recalled, hint, summary, tools } = found;
    // Room for the block is reserved before the window is cut; the block sent never outgrows it.
    const reserved = memoryBlock(recalled, this.deps.memory?.tokens ?? 0);
    const skill = found.skill?.block ?? null;
    const soulTokens = estimateTokens(this.deps.soul.text);
    const toolTokens = tools?.tokens ?? 0;
    const spent =
      soulTokens +
      toolTokens +
      tokensOf(reserved) +
      tokensOf(hint) +
      tokensOf(skill) +
      estimateTokens(userMessage);
    const historyBudget = Math.max(0, inputBudgetTokens(this.deps.window) - spent);
    const nextTools = Math.max(toolTokens, tools?.maxTokens ?? 0);
    const nextHistoryBudget = Math.min(
      historyBudget,
      this.nextTurnBudget(soulTokens, userMessage, hint, skill, nextTools),
    );
    const kept = selectHistoryWindow(history, Math.max(0, historyBudget - tokensOf(summary)));
    const block = memoryBlock(outsideWindow(recalled, kept), tokensOf(reserved));
    const messages = this.layout({ hint, summary, kept, skill, block, userMessage });
    const budget = contextBudget(
      {
        soul: soulTokens,
        tone: tokensOf(hint),
        session_summary: tokensOf(summary),
        skill: tokensOf(skill),
        memories: tokensOf(block),
        history: kept.reduce((sum, m) => sum + estimateTokens(m.content), 0),
        tools: toolTokens,
        user_message: estimateTokens(userMessage),
      },
      tools?.savedTokens ?? 0,
    );
    return this.built({ messages, budget, historyBudget, nextHistoryBudget }, found);
  }

  /** Stable first (a cacheable prefix), query-specific last, next to the question (ADR-0012). */
  private layout(parts: {
    readonly hint: string | null;
    readonly summary: string | null;
    readonly kept: readonly Message[];
    readonly skill: string | null;
    readonly block: string | null;
    readonly userMessage: string;
  }): readonly ModelMessage[] {
    return [
      { role: "system", content: this.deps.soul.text },
      ...systemMessage(parts.hint),
      // The summary covers the Turns before the window, so it goes right before the history.
      ...systemMessage(parts.summary),
      ...parts.kept.map((m) => ({ role: m.role, content: m.content })),
      ...systemMessage(parts.skill),
      ...systemMessage(parts.block),
      { role: "user", content: parts.userMessage },
    ];
  }

  private built(
    sized: Pick<BuiltContext, "messages" | "budget" | "historyBudget" | "nextHistoryBudget">,
    found: Found,
  ): BuiltContext {
    const matched = found.skill ? { skill: found.skill.match } : {};
    return {
      ...sized,
      window: this.deps.window,
      ...matched,
      ...(found.tools ? { tools: found.tools.built } : {}),
    };
  }

  /** `window − reserve` less the Soul and every block of the next Turn at its cap. */
  private nextTurnBudget(
    soulTokens: number,
    userMessage: string,
    hint: string | null,
    skill: string | null,
    toolTokens: number,
  ): number {
    const caps = this.deps.nextTurnCaps ?? {
      userMessageTokens: estimateTokens(userMessage),
      toneTokens: tokensOf(hint),
      skillTokens: tokensOf(skill),
    };
    const nextSpent =
      soulTokens +
      toolTokens +
      (this.deps.memory?.tokens ?? 0) +
      caps.toneTokens +
      caps.skillTokens +
      caps.userMessageTokens;
    return Math.max(0, inputBudgetTokens(this.deps.window) - nextSpent);
  }

  /** A failed optional block: told through `warn`, and the Turn goes on without it. */
  private without(block: string, error: unknown): null {
    this.deps.warn?.(`context.${block} failed: ${safeErrorText(error)}`);
    return null;
  }

  /** The Session's summary block; none yet, or a failed read, means a Turn without it. */
  private async sessionSummary({ userId, sessionId }: Envelope): Promise<string | null> {
    if (!this.deps.summaries) return null;
    try {
      const summary = await this.deps.summaries.find(userId, sessionId);
      return summary ? sessionSummaryBlock(summary.content) : null;
    } catch (error) {
      return this.without("session_summary", error);
    }
  }

  /** At most one active Skill as guidance; any failure means a Turn without it. Knows nothing of tools. */
  private async matchSkill(text: string, turn: ContextTurn): Promise<MatchedSkill | null> {
    if (!this.deps.skillMatcher) return null;
    try {
      return await this.deps.skillMatcher.match(turn.envelope.userId, text);
    } catch (error) {
      return this.without("skill", error);
    }
  }

  /**
   * The toolsets matched to the query; knows nothing of Skills. Null without a tool step. No matcher
   * offers every granted tool; a throwing one is told through `warn` and falls back to every granted tool.
   */
  private async matchTools(text: string, turn: ContextTurn): Promise<ToolSelection | null> {
    if (!turn.policy || !this.deps.toolOffer) return null;
    if (!this.deps.toolMatcher) return ALL_TOOLS;
    const parent = turn.toolsParent ?? turn.parent;
    try {
      return await this.deps.toolMatcher.select(turn.policy, turn.toolQuery ?? { text }, {
        traceId: turn.envelope.traceId,
        ...(parent ? { parent } : {}),
      });
    } catch (error) {
      this.without("tools", error);
      return TOOLS_FALLBACK;
    }
  }

  /** One tone hint right after the Soul; an Affect failure means a Turn without it. Tone only. */
  private async toneHint(userId: string): Promise<string | null> {
    if (!this.deps.tone) return null;
    try {
      return await this.deps.tone.toneHint(userId);
    } catch (error) {
      return this.without("tone", error);
    }
  }

  /**
   * The recalled Memories at or above the relevance floor, best first. A Recall failure means a
   * Turn without Memories; the reader's `recall` span records the failure.
   */
  private async recallMemories(text: string, turn: ContextTurn): Promise<readonly MemoryHit[]> {
    if (!this.deps.memory) return [];
    const options = turn.parent ? { parent: turn.parent } : {};
    const floor = this.deps.memory.minRelevance ?? 0;
    try {
      const hits = await this.deps.memory.reader.recall(
        { text, limit: RECALL_LIMIT },
        turn.envelope,
        options,
      );
      return hits.filter((h) => h.relevance >= floor);
    } catch {
      return [];
    }
  }
}
