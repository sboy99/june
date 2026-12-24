import { SPAN_ATTRIBUTE, SPAN_NAME, withSpan } from "@june/core";
import type {
  ApprovalDecision,
  IApprovalPause,
  ITracer,
  LoopEvent,
  PendingApproval,
  ToolCall,
} from "@june/core";

import type { CallPlan, RunScope } from "./types.ts";

/** Pauses the Loop on an `ask` verdict until a person answers. */
export class ApprovalGate {
  constructor(
    private readonly approvals: IApprovalPause,
    private readonly tracer: ITracer,
  ) {}

  /** Opens an Approval, tells the client, waits for the decision, tells the client the wait is over. */
  public async *ask(
    scope: RunScope,
    call: ToolCall,
    plan: CallPlan,
  ): AsyncGenerator<LoopEvent, ApprovalDecision> {
    const pending = await this.approvals.open(scope.envelope, call, {
      toolCallId: plan.recordId,
      timeoutMs: scope.policy.budgets.approvalTimeoutMs,
      signal: scope.signal,
    });
    const { callId, toolName } = plan.shown;
    yield {
      type: "approval_requested",
      approvalId: pending.approvalId,
      callId,
      toolName,
      args: plan.storedArgs,
    };
    const decision = await scope.budget.pausedDuring(() =>
      this.awaitDecision(scope, pending, callId),
    );
    yield { type: "approval_decided", approvalId: pending.approvalId, callId, decision };
    return decision;
  }

  /** The only place the Loop blocks on a person; callers wrap it in `budget.pausedDuring`. */
  private awaitDecision(
    scope: RunScope,
    pending: PendingApproval,
    callId: string,
  ): Promise<ApprovalDecision> {
    const options = {
      traceId: scope.envelope.traceId,
      parent: scope.span,
      // Until the call has a span of its own, this is the step its chat row opens.
      attributes: { [SPAN_ATTRIBUTE.toolCallId]: callId },
    };
    return withSpan(this.tracer, SPAN_NAME.approvalWait, options, () => pending.decision);
  }
}
