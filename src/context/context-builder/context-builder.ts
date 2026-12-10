import { contextBudget, estimateTokens, inputBudgetTokens, sessionSummaryBlock } from "@june/core";
import type { Envelope, MatchedSkill, MemoryHit, Message, ModelMessage } from "@june/core";

import type { OfferedTools } from "../offer-tools.ts";
import { type ContextParts, createContextParts } from "./context-parts.ts";
import type { BuiltContext, ContextBuilderDeps, ContextTurn } from "./types.ts";
import { without } from "./without.ts";

/** What the Turn's lookups found; each is absent when its source is off or failed. */
interface Found {
  readonly recalled: readonly MemoryHit[];
  readonly hint: string | null;
  readonly skill: MatchedSkill | null;
  readonly summary: string | null;
  readonly tools: OfferedTools | null;
}

const NOTHING_FOUND: Found = { recalled: [], hint: null, skill: null, summary: null, tools: null };

const tokensOf = (text: string | null): number => (text ? estimateTokens(text) : 0);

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
 * The history window, Skill block, Memories block and tool step are their own classes; this one composes them.
 */
export class ContextBuilder {
  constructor(
    private readonly deps: ContextBuilderDeps,
    private readonly parts: ContextParts = createContextParts(deps),
  ) {}

  /**
   * Recalls once with the new message. The history budget is what is left of `window − reserve`
   * after the Soul, the tool definitions, every block and the new message; the history window
   * (newest whole Turns) is cut to it. The new message is always sent.
   */
  public async build(
    history: readonly Message[],
    userMessage: string,
    turn?: ContextTurn,
  ): Promise<BuiltContext> {
    const found = turn ? await this.lookUp(userMessage, turn) : NOTHING_FOUND;
    return this.assemble(history, userMessage, found);
  }

  /**
   * Recall, tone, Skill matching, tool matching and the Session summary run in parallel: none reads
   * another's result. Each catches its own failure, so none rejects. Only the tool offer waits, as
   * "Skill wins" needs both the Skill and the tool selection.
   */
  private async lookUp(text: string, turn: ContextTurn): Promise<Found> {
    const [recalled, hint, skill, selection, summary] = await Promise.all([
      this.parts.memories.recall(text, turn),
      this.toneHint(turn.envelope.userId),
      this.parts.skill.match(text, turn),
      this.parts.tools.select(text, turn),
      this.sessionSummary(turn.envelope),
    ]);
    const tools = this.parts.tools.offer(turn, selection, skill?.match);
    return { recalled, hint, skill, summary, tools };
  }

  private assemble(history: readonly Message[], userMessage: string, found: Found): BuiltContext {
    const { recalled, hint, summary, tools } = found;
    const { memories, history: window } = this.parts;
    // Room for the block is reserved before the window is cut; the block sent never outgrows it.
    const reserved = memories.block(recalled, memories.tokens);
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
    const kept = window.cut(history, historyBudget - tokensOf(summary));
    const block = memories.block(window.withoutSeen(recalled, kept), tokensOf(reserved));
    const messages = this.layout({ hint, summary, kept, skill, block, userMessage });
    const budget = contextBudget(
      {
        soul: soulTokens,
        tone: tokensOf(hint),
        session_summary: tokensOf(summary),
        skill: tokensOf(skill),
        memories: tokensOf(block),
        history: window.tokens(kept),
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
      this.parts.memories.tokens +
      caps.toneTokens +
      caps.skillTokens +
      caps.userMessageTokens;
    return Math.max(0, inputBudgetTokens(this.deps.window) - nextSpent);
  }

  /** The Session's summary block; none yet, or a failed read, means a Turn without it. */
  private async sessionSummary({ userId, sessionId }: Envelope): Promise<string | null> {
    if (!this.deps.summaries) return null;
    try {
      const summary = await this.deps.summaries.find(userId, sessionId);
      return summary ? sessionSummaryBlock(summary.content) : null;
    } catch (error) {
      return without(this.deps.warn, "session_summary", error);
    }
  }

  /** One tone hint right after the Soul; an Affect failure means a Turn without it. Tone only. */
  private async toneHint(userId: string): Promise<string | null> {
    if (!this.deps.tone) return null;
    try {
      return await this.deps.tone.toneHint(userId);
    } catch (error) {
      return without(this.deps.warn, "tone", error);
    }
  }
}
