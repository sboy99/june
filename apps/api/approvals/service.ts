import type { AnswerOutcome, ApprovalDecision, IApprovalPause } from "@june/core";

export interface ApprovalsDeps {
  readonly approvals: IApprovalPause;
  /** The single configured user (`JUNE_USER_ID`). */
  readonly userId: string;
}

/** Answers a pending Approval for the configured user; the outcome is a domain result, never an HTTP status. */
export function answerApproval(
  { approvals, userId }: ApprovalsDeps,
  approvalId: string,
  decision: ApprovalDecision,
  sessionId: string | undefined,
): Promise<AnswerOutcome> {
  return approvals.answer({ userId, ...(sessionId ? { sessionId } : {}) }, approvalId, decision);
}
