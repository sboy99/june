import type { AnswerOutcome, ApprovalScope, IApprovalPause, PendingApproval } from "@june/core";

/**
 * The worker's `IApprovalPause` (ADR-0006): nobody is present to answer, so none is ever opened.
 * Gate 2 rewrites every `ask` to `deny` for the scheduler and subagent Principals, so the Loop
 * never reaches `open`; if it does, that is a wiring bug and it fails loudly.
 */
export class UnattendedApprovalPause implements IApprovalPause {
  public async open(): Promise<PendingApproval> {
    throw new Error(
      "an Approval was requested in an unattended Loop; Gate 2 should have denied it",
    );
  }

  public async answer(_scope: ApprovalScope, _approvalId: string): Promise<AnswerOutcome> {
    return "not_found";
  }
}
