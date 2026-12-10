import type { IAffectRepository, IFeedbackRepository } from "@june/core";

export interface ForgetLearningDeps {
  readonly feedback: Pick<IFeedbackRepository, "deleteByUser">;
  readonly affect: Pick<IAffectRepository, "delete">;
}

export interface ForgetLearningResult {
  readonly feedbackRemoved: number;
  readonly affectRemoved: boolean;
}

/** The Feedback and Affect part of a full forget: removes both for the user, and only that user. */
export async function forgetLearningState(
  { feedback, affect }: ForgetLearningDeps,
  userId: string,
): Promise<ForgetLearningResult> {
  const [feedbackRemoved, affectRemoved] = await Promise.all([
    feedback.deleteByUser(userId),
    affect.delete(userId),
  ]);
  return { feedbackRemoved, affectRemoved };
}
