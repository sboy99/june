import type { FeedbackRecorder, RecordFeedbackResult, ThumbsKind } from "@june/feedback";

export interface FeedbackDeps {
  readonly feedback: Pick<FeedbackRecorder, "record">;
  /** The single configured user (`JUNE_USER_ID`). */
  readonly userId: string;
}

/** Records thumbs for the configured user; another user's Turn is `not_found`. */
export function giveThumbs(
  { feedback, userId }: FeedbackDeps,
  sessionId: string,
  turnId: string,
  kind: ThumbsKind,
): Promise<RecordFeedbackResult> {
  return feedback.record(userId, sessionId, turnId, kind);
}
