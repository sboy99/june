import { fakeClock } from "@june/core";
import type {
  Chunk,
  Feedback,
  FeedbackKind,
  IClock,
  IFeedbackRepository,
  IModelGateway,
  ModelRequest,
} from "@june/core";

import { InferredFeedbackRecorder } from "./inferred-feedback-recorder.ts";

/** Minimal in-test Feedback repository (modules may not import `@june/store`). */
export class FakeFeedback implements IFeedbackRepository {
  rows: Feedback[] = [];
  public async insert(feedback: Feedback): Promise<void> {
    this.rows = [...this.rows, feedback];
  }
  public async listByTurn(userId: string, turnId: string) {
    return this.rows.filter((f) => f.userId === userId && f.turnId === turnId);
  }
  public async listSince(userId: string, since: string) {
    return this.rows.filter((f) => f.userId === userId && f.createdAt >= since);
  }
  public async deleteByUser(userId: string): Promise<number> {
    const before = this.rows.length;
    this.rows = this.rows.filter((f) => f.userId !== userId);
    return before - this.rows.length;
  }
}

/** Replies with scripted text, one per call, and records the requests. */
export class ScriptedGateway implements IModelGateway {
  readonly requests: ModelRequest[] = [];
  constructor(private readonly replies: readonly string[]) {}
  public async *stream(request: ModelRequest): AsyncGenerator<Chunk> {
    this.requests.push(request);
    yield {
      type: "delta",
      text: this.replies[Math.min(this.requests.length, this.replies.length) - 1]!,
    };
  }
}

export function recorderWith(clock: IClock = fakeClock("2026-01-01T01:00:00.000Z")) {
  const feedback = new FakeFeedback();
  const applied: string[] = [];
  let next = 0;
  const recorder = new InferredFeedbackRecorder({
    feedback,
    affect: {
      applyFeedback: async (userId: string, kind: FeedbackKind, turnId: string) =>
        void applied.push(`${userId}:${kind}:${turnId}`),
    },
    clock,
    ids: { next: () => `fb${++next}`, nextTraceId: () => "0".repeat(32) },
  });
  return { recorder, feedback, applied };
}
