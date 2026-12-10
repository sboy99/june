import { contextBudget, estimateTokens, selectHistoryWindow } from "@june/core";
import type {
  ContextBudget,
  Envelope,
  IMemoryReader,
  IToneSource,
  ITraceSpan,
  Memory,
  Message,
  ModelMessage,
} from "@june/core";
import type { SkillMatch, SkillMatcher } from "./skill-matcher.ts";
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
}

/** The Turn the context is built for: who is asking, and the span Recall nests under. */
export interface ContextTurn {
  readonly envelope: Envelope;
  readonly parent?: ITraceSpan;
  /** Called when a Skill is injected, so the Turn can narrow its Grant to the ceiling and record the injection. */
  readonly onSkill?: (match: SkillMatch) => void;
}

/** One line per Memory; a closing tag is escaped and newlines flattened so content cannot leave the block. */
function memoryLine(m: Memory): string {
  const content = m.content.replace(CLOSING_TAG, "&lt;/memories").replace(/[\r\n]+/g, " ");
  return `- [${m.kind}, ${m.createdAt.slice(0, ISO_DATE_LENGTH)}] ${content}`;
}

/** The messages to send and what each component costs. `budget.tokens.tools` is 0: the Loop offers the tools. */
export interface BuiltContext {
  readonly messages: readonly ModelMessage[];
  readonly budget: ContextBudget;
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

const systemMessage = (content: string | null): readonly ModelMessage[] => (content ? [{ role: "system", content }] : []);

/**
 * Builds the model context in this order: Soul, tone hint, history, the `<skill>` block, the
 * `<memories untrusted="true">` block, then the new user message. Each optional block is its own
 * system message and is left out when empty. Without `memory` (or without a Turn) there is no Recall.
 */
export class ContextBuilder {
  constructor(
    private readonly soul: SoulProvider,
    private readonly historyTokens: number,
    private readonly memory?: MemoryContext,
    private readonly tone?: IToneSource,
    private readonly skillMatcher?: SkillMatcher,
  ) {}

  /**
   * Recalls once with the new message. The block's tokens come out of `historyTokens` before the
   * history window (newest whole Turns) is cut. The new message is always sent.
   */
  async build(history: readonly Message[], userMessage: string, turn?: ContextTurn): Promise<BuiltContext> {
    const block = turn ? await this.recallBlock(userMessage, turn) : null;
    const hint = turn ? await this.toneHint(turn.envelope.userId) : null;
    const skill = turn ? await this.skillBlock(userMessage, turn) : null;
    const spent = tokensOf(block) + tokensOf(hint) + tokensOf(skill);
    const kept = selectHistoryWindow(history, Math.max(0, this.historyTokens - spent));
    // Stable first (a cacheable prefix), query-specific last, next to the question (ADR-0012).
    const messages: ModelMessage[] = [
      { role: "system", content: this.soul.text },
      ...systemMessage(hint),
      // The `<session_summary>` block (decision 4) goes here, before the history it precedes.
      ...kept.map((m) => ({ role: m.role, content: m.content })),
      ...systemMessage(skill),
      ...systemMessage(block),
      { role: "user", content: userMessage },
    ];
    const budget = contextBudget({
      soul: estimateTokens(this.soul.text),
      tone: tokensOf(hint),
      skill: tokensOf(skill),
      memories: tokensOf(block),
      history: kept.reduce((sum, m) => sum + estimateTokens(m.content), 0),
      user_message: estimateTokens(userMessage),
    });
    return { messages, budget };
  }

  /** At most one active Skill as guidance; any failure means a Turn without it. Reports the match to the Turn. */
  private async skillBlock(text: string, turn: ContextTurn): Promise<string | null> {
    if (!this.skillMatcher) return null;
    try {
      const matched = await this.skillMatcher.match(turn.envelope.userId, text);
      if (!matched) return null;
      turn.onSkill?.(matched.match);
      return matched.block;
    } catch {
      return null;
    }
  }

  /** One tone hint right after the Soul; an Affect failure means a Turn without it. Tone only. */
  private async toneHint(userId: string): Promise<string | null> {
    if (!this.tone) return null;
    try {
      return await this.tone.toneHint(userId);
    } catch {
      return null;
    }
  }

  /** A Recall failure means a Turn without Memories; the reader's `recall` span records the failure. */
  private async recallBlock(text: string, turn: ContextTurn): Promise<string | null> {
    if (!this.memory) return null;
    const options = turn.parent ? { parent: turn.parent } : {};
    try {
      const hits = await this.memory.reader.recall({ text, limit: RECALL_LIMIT }, turn.envelope, options);
      return memoryBlock(
        hits.map((h) => h.memory),
        this.memory.tokens,
      );
    } catch {
      return null;
    }
  }
}
