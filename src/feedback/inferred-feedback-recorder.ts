import { isoAt } from "@june/core";
import type { FeedbackKind, IFeedbackRepository } from "@june/core";

/** The kinds the worker infers; thumbs come from the user through `FeedbackRecorder`. */
export type InferredKind = Extract<FeedbackKind, "correction" | "re_ask" | "abandon">;

export interface InferredFeedbackRecorderDeps {
  readonly feedback: IFeedbackRepository;
  /** Moves the user's Affect for each stored Feedback (tone only). */
  readonly affect?: { applyFeedback(userId: string, kind: FeedbackKind, turnId: string): Promise<unknown> };
  readonly clock?: () => number;
  readonly newId?: () => string;
}

/**
 * Stores inferred Feedback at most once per user, Turn and kind, so a job rerun or a repeated sweep
 * records nothing new and moves Affect only once.
 */
export class InferredFeedbackRecorder {
  private readonly clock: () => number;
  private readonly newId: () => string;

  constructor(private readonly deps: InferredFeedbackRecorderDeps) {
    this.clock = deps.clock ?? Date.now;
    this.newId = deps.newId ?? (() => crypto.randomUUID());
  }

  /** True when it stored a new row, false when this Turn already had one of that kind. */
  async record(userId: string, turnId: string, kind: InferredKind): Promise<boolean> {
    const existing = await this.deps.feedback.listByTurn(userId, turnId);
    if (existing.some((f) => f.kind === kind)) return false;
    await this.deps.feedback.insert({ id: this.newId(), userId, turnId, kind, createdAt: isoAt(this.clock()) });
    await this.deps.affect?.applyFeedback(userId, kind, turnId);
    return true;
  }
}
