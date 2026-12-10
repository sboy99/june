import { isoAt } from "@june/core";
import type {
  FeedbackKind,
  IClock,
  IFeedbackRepository,
  IIdGenerator,
  IMessageRepository,
  ISessionRepository,
} from "@june/core";

/** The kinds a user gives directly; the rest are inferred by the worker. */
export type ThumbsKind = Extract<FeedbackKind, "thumbs_up" | "thumbs_down">;

/** Unknown Turn, another user's Turn and an unknown Session are all `not_found`, so nothing leaks. */
export type RecordFeedbackResult =
  | { readonly ok: true; readonly feedbackId: string }
  | { readonly ok: false; readonly reason: "not_found" };

export interface FeedbackRecorderDeps {
  readonly sessions: ISessionRepository;
  readonly messages: IMessageRepository;
  readonly feedback: IFeedbackRepository;
  /** Moves the user's Affect for each stored Feedback (tone only). */
  readonly affect?: {
    applyFeedback(userId: string, kind: FeedbackKind, turnId: string): Promise<unknown>;
  };
  readonly clock: IClock;
  readonly ids: IIdGenerator;
}

/** Records the user's thumbs against one Turn (the Turn id is its user message id). */
export class FeedbackRecorder {
  private readonly clock: IClock;
  private readonly ids: IIdGenerator;

  constructor(private readonly deps: FeedbackRecorderDeps) {
    this.clock = deps.clock;
    this.ids = deps.ids;
  }

  public async record(
    userId: string,
    sessionId: string,
    turnId: string,
    kind: ThumbsKind,
  ): Promise<RecordFeedbackResult> {
    const session = await this.deps.sessions.findById(userId, sessionId);
    if (!session) return { ok: false, reason: "not_found" };
    const messages = await this.deps.messages.listBySession(userId, sessionId);
    if (!messages.some((m) => m.id === turnId && m.role === "user"))
      return { ok: false, reason: "not_found" };
    const feedbackId = this.ids.next();
    await this.deps.feedback.insert({
      id: feedbackId,
      userId,
      turnId,
      kind,
      createdAt: this.clock.now().toISOString(),
    });
    await this.deps.affect?.applyFeedback(userId, kind, turnId);
    return { ok: true, feedbackId };
  }
}
