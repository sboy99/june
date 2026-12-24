import type { ApprovalListQuery } from "@june/contracts/approvals";
import { MAX_PAGE_SIZE } from "@june/contracts/threads";
import type {
  AnswerOutcome,
  ApprovalDecision,
  ApprovalListing,
  IApprovalPause,
  IApprovalReader,
} from "@june/core";

export interface ApprovalsDeps {
  readonly approvals: IApprovalPause;
  /** The single configured user (`JUNE_USER_ID`). */
  readonly userId: string;
  /** Behind `GET /approvals`, which is mounted only when this is supplied. */
  readonly approvalReader?: IApprovalReader;
}

/** The user's asks that match, oldest first: at most the newest `MAX_PAGE_SIZE`. */
export function listApprovals(
  reader: IApprovalReader,
  userId: string,
  query: ApprovalListQuery,
): Promise<readonly ApprovalListing[]> {
  return reader.list(userId, { ...query, limit: MAX_PAGE_SIZE });
}

/** Answers a pending Approval for the configured user; the outcome is a domain result, never an HTTP status. */
export function answerApproval(
  { approvals, userId }: ApprovalsDeps,
  approvalId: string,
  decision: ApprovalDecision,
  sessionId: string,
): Promise<AnswerOutcome> {
  return approvals.answer({ userId, sessionId }, approvalId, decision);
}
