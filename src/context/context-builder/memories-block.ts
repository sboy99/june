import { edgeOrder, estimateTokens } from "@june/core";
import type { Memory, MemoryHit } from "@june/core";

import type { ContextTurn, MemoryContext } from "./types.ts";

/** How many Memories one Recall asks for; the token budget decides how many are sent. */
export const RECALL_LIMIT = 10;
const OPEN_TAG = '<memories untrusted="true">';
const CLOSE_TAG = "</memories>";
const CLOSING_TAG = /<\/\s*memories/gi;
const ISO_DATE_LENGTH = 10;

/** One line per Memory; a closing tag is escaped and newlines flattened so content cannot leave the block. */
function memoryLine(m: Memory): string {
  const content = m.content.replace(CLOSING_TAG, "&lt;/memories").replace(/[\r\n]+/g, " ");
  return `- [${m.kind}, ${m.createdAt.slice(0, ISO_DATE_LENGTH)}] ${content}`;
}

const wrapBlock = (lines: readonly string[]): string => [OPEN_TAG, ...lines, CLOSE_TAG].join("\n");

/** The `<memories>` block of a Turn: Recall, then the best-ranked hits that fit, in edge order. */
export class MemoriesBlock {
  constructor(private readonly memory: MemoryContext | undefined) {}

  /** The token budget of the block; 0 without Recall. */
  public get tokens(): number {
    return this.memory?.tokens ?? 0;
  }

  /**
   * The recalled Memories at or above the relevance floor, and every stand-in, best first. A Recall
   * failure means a Turn without Memories; the reader's `recall` span records the failure.
   */
  public async recall(text: string, turn: ContextTurn): Promise<readonly MemoryHit[]> {
    if (!this.memory) return [];
    const options = turn.parent ? { parent: turn.parent } : {};
    const floor = this.memory.minRelevance ?? 0;
    try {
      const hits = await this.memory.reader.recall(
        { text, limit: RECALL_LIMIT },
        turn.envelope,
        options,
      );
      return hits.filter((h) => h.standIn || h.relevance >= floor);
    } catch {
      return [];
    }
  }

  /**
   * The best-ranked Memories whose block fits `tokens`; one that does not fit is skipped. Selection
   * takes the hits best first; only the ones chosen are then put in edge order (best first,
   * second-best last, weakest in the middle) so the same Memories, and tokens, are sent. Null when none fit.
   */
  public block(hits: readonly MemoryHit[], tokens: number): string | null {
    let chosen: readonly MemoryHit[] = [];
    for (const hit of hits) {
      const candidate = [...chosen, hit];
      if (estimateTokens(wrapBlock(candidate.map((h) => memoryLine(h.memory)))) <= tokens)
        chosen = candidate;
    }
    if (chosen.length === 0) return null;
    return wrapBlock(edgeOrder(chosen, (h) => h.relevance).map((h) => memoryLine(h.memory)));
  }
}
