import {
  contextBudget,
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
  IToneSource,
  ITraceSpan,
  Memory,
  Message,
  ModelMessage,
} from "@june/core";

import type { MatchedSkill, SkillMatch, SkillMatcher } from "./skill-matcher.ts";
import type { SoulProvider } from "./soul-provider.ts";

export type { SkillContext, SkillMatch } from "./skill-matcher.ts";
export { SkillMatcher } from "./skill-matcher.ts";

/** How many Memories one Recall asks for; the token budget decides how many are sent. */
export const RECALL_LIMIT = 10;
const OPEN_TAG = '<memories untrusted="true">';
const CLOSE_TAG = "</memories>";
const CLOSING_TAG = /<\/\s*memories/gi;
const ISO_DATE_LENGTH = 10;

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

/** The Turn the context is built for: who is asking, and the span Recall nests under. */
export interface ContextTurn {
  readonly envelope: Envelope;
  readonly parent?: ITraceSpan;
  /** Called when a Skill is injected, so the Turn can narrow its Grant to the ceiling and record the injection. */
  readonly onSkill?: (match: SkillMatch) => void;
  /**
   * Estimated tokens of the tool definitions the Loop will offer with this Skill (or none); they
   * come out of the history budget. A Skill's Tool ceiling decides the toolsets, so it is asked after matching.
   */
  readonly toolTokens?: (skill: SkillMatch | undefined) => number;
  /** The most tool-definition tokens any Loop of this Policy may be offered; sizes the next Turn. Default: this Turn's. */
  readonly maxToolTokens?: number;
}

/** One line per Memory; a closing tag is escaped and newlines flattened so content cannot leave the block. */
function memoryLine(m: Memory): string {
  const content = m.content.replace(CLOSING_TAG, "&lt;/memories").replace(/[\r\n]+/g, " ");
  return `- [${m.kind}, ${m.createdAt.slice(0, ISO_DATE_LENGTH)}] ${content}`;
}

/**
 * The messages to send, what each component costs and the window they were cut for.
 * `budget.tokens.tools` is 0: the Loop offers the tools.
 */
export interface BuiltContext {
  readonly messages: readonly ModelMessage[];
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
}

const tokensOf = (text: string | null): number => (text ? estimateTokens(text) : 0);

const wrapBlock = (lines: readonly string[]): string => [OPEN_TAG, ...lines, CLOSE_TAG].join("\n");

/** The best-ranked Memories whose block fits `tokens`; one that does not fit is skipped. Null when none fit. */
function memoryBlock(memories: readonly Memory[], tokens: number): string | null {
  let lines: readonly string[] = [];
  for (const m of memories) {
    const candidate = [...lines, memoryLine(m)];
    if (estimateTokens(wrapBlock(candidate)) <= tokens) lines = candidate;
  }
  return lines.length === 0 ? null : wrapBlock(lines);
}

/**
 * Drops Memories extracted from a Turn in the history window: the model already sees that Turn.
 * A Turn's id is its user message's id; Memories with no Turn id (Reflection, user-stated) stay.
 */
function outsideWindow(memories: readonly Memory[], kept: readonly Message[]): readonly Memory[] {
  const inWindow = new Set(kept.filter((m) => m.role === "user").map((m) => m.id));
  return memories.filter((m) => m.provenance.turnId === null || !inWindow.has(m.provenance.turnId));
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
  readonly skillMatcher?: SkillMatcher | undefined;
  /** The Session summary of the Turns that fell out of the window. Omit for a builder that never sends one. */
  readonly summaries?: ISessionSummaryReader | undefined;
  /** Omit to size the next Turn by this Turn's blocks (tests). */
  readonly nextTurnCaps?: NextTurnCaps | undefined;
  /** Told when an optional block (summary, Skill, tone) fails and the Turn goes on without it. */
  readonly warn?: ((message: string) => void) | undefined;
}

const systemMessage = (content: string | null): readonly ModelMessage[] =>
  content ? [{ role: "system", content }] : [];

/**
 * Builds the model context in this order: Soul, tone hint, the `<session_summary untrusted="true">`
 * block, history, the `<skill>` block, the `<memories untrusted="true">` block, then the new user message. Each optional block is its own
 * system message and is left out when empty. Without `memory` (or without a Turn) there is no Recall.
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
    const recalled = turn ? await this.recallMemories(userMessage, turn) : [];
    // Room for the block is reserved before the window is cut; the block sent never outgrows it.
    const reserved = memoryBlock(recalled, this.deps.memory?.tokens ?? 0);
    const hint = turn ? await this.toneHint(turn.envelope.userId) : null;
    const matched = turn ? await this.skillBlock(userMessage, turn) : null;
    const skill = matched?.block ?? null;
    const summary = turn ? await this.sessionSummary(turn.envelope) : null;
    const soulTokens = estimateTokens(this.deps.soul.text);
    const toolTokens = turn?.toolTokens?.(matched?.match) ?? 0;
    const spent =
      soulTokens +
      toolTokens +
      tokensOf(reserved) +
      tokensOf(hint) +
      tokensOf(skill) +
      estimateTokens(userMessage);
    const historyBudget = Math.max(0, inputBudgetTokens(this.deps.window) - spent);
    const caps = this.deps.nextTurnCaps ?? {
      userMessageTokens: estimateTokens(userMessage),
      toneTokens: tokensOf(hint),
      skillTokens: tokensOf(skill),
    };
    const nextSpent =
      soulTokens +
      Math.max(toolTokens, turn?.maxToolTokens ?? 0) +
      (this.deps.memory?.tokens ?? 0) +
      caps.toneTokens +
      caps.skillTokens +
      caps.userMessageTokens;
    const nextHistoryBudget = Math.min(
      historyBudget,
      Math.max(0, inputBudgetTokens(this.deps.window) - nextSpent),
    );
    const kept = selectHistoryWindow(history, Math.max(0, historyBudget - tokensOf(summary)));
    const block = memoryBlock(outsideWindow(recalled, kept), tokensOf(reserved));
    // Stable first (a cacheable prefix), query-specific last, next to the question (ADR-0012).
    const messages: ModelMessage[] = [
      { role: "system", content: this.deps.soul.text },
      ...systemMessage(hint),
      // The summary covers the Turns before the window, so it goes right before the history.
      ...systemMessage(summary),
      ...kept.map((m) => ({ role: m.role, content: m.content })),
      ...systemMessage(skill),
      ...systemMessage(block),
      { role: "user", content: userMessage },
    ];
    const budget = contextBudget({
      soul: estimateTokens(this.deps.soul.text),
      tone: tokensOf(hint),
      session_summary: tokensOf(summary),
      skill: tokensOf(skill),
      memories: tokensOf(block),
      history: kept.reduce((sum, m) => sum + estimateTokens(m.content), 0),
      user_message: estimateTokens(userMessage),
    });
    return { messages, budget, window: this.deps.window, historyBudget, nextHistoryBudget };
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

  /** At most one active Skill as guidance; any failure means a Turn without it. Reports the match to the Turn. */
  private async skillBlock(text: string, turn: ContextTurn): Promise<MatchedSkill | null> {
    if (!this.deps.skillMatcher) return null;
    try {
      const matched = await this.deps.skillMatcher.match(turn.envelope.userId, text);
      if (!matched) return null;
      turn.onSkill?.(matched.match);
      return matched;
    } catch (error) {
      return this.without("skill", error);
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
  private async recallMemories(text: string, turn: ContextTurn): Promise<readonly Memory[]> {
    if (!this.deps.memory) return [];
    const options = turn.parent ? { parent: turn.parent } : {};
    const floor = this.deps.memory.minRelevance ?? 0;
    try {
      const hits = await this.deps.memory.reader.recall(
        { text, limit: RECALL_LIMIT },
        turn.envelope,
        options,
      );
      return hits.filter((h) => h.relevance >= floor).map((h) => h.memory);
    } catch {
      return [];
    }
  }
}
