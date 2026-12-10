import { estimateTokens, selectHistoryWindow } from "@june/core";
import type { MemoryHit, Message } from "@june/core";

/** The history slot: the newest whole Turns that fit a budget. */
export class HistoryWindow {
  /** The newest whole Turns of `history` within `budget` tokens (a negative budget is 0). */
  public cut(history: readonly Message[], budget: number): readonly Message[] {
    return selectHistoryWindow(history, Math.max(0, budget));
  }

  public tokens(kept: readonly Message[]): number {
    return kept.reduce((sum, m) => sum + estimateTokens(m.content), 0);
  }

  /**
   * Drops Memories extracted from a Turn in the window: the model already sees that Turn.
   * A Turn's id is its user message's id; Memories with no Turn id (Reflection, user-stated) stay.
   */
  public withoutSeen(hits: readonly MemoryHit[], kept: readonly Message[]): readonly MemoryHit[] {
    const inWindow = new Set(kept.filter((m) => m.role === "user").map((m) => m.id));
    return hits.filter(
      ({ memory }) => memory.provenance.turnId === null || !inWindow.has(memory.provenance.turnId),
    );
  }
}
