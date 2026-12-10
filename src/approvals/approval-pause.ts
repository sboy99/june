import { sha256Hex } from "@june/core";
import type {
  AnswerOutcome,
  ApprovalDecision,
  ApprovalRecord,
  ApprovalScope,
  ApprovalStatus,
  Envelope,
  IApprovalPause,
  IApprovalRepository,
  IAuditLog,
  IClock,
  IEventBus,
  IIdGenerator,
  OpenApprovalOptions,
  PendingApproval,
  ToolCall,
} from "@june/core";

type Decided = Exclude<ApprovalStatus, "pending">;

interface Waiting {
  readonly envelope: Envelope;
  readonly toolCallId: string;
  readonly settle: (decision: ApprovalDecision) => void;
  readonly stop: () => void;
}

/**
 * Holds one pending promise per Approval id, in memory. Nothing is persisted that could resume a
 * Loop, so a restart is a denial (ADR-0004): `recover` denies what a dead process left pending.
 * Every decision writes the `approvals` row and an `approval.decided` audit entry.
 */
export class ApprovalPause implements IApprovalPause {
  private readonly waiting = new Map<string, Waiting>();

  constructor(
    private readonly approvals: IApprovalRepository,
    private readonly audit: IAuditLog,
    private readonly events: IEventBus,
    private readonly clock: IClock,
    private readonly ids: IIdGenerator,
  ) {}

  public async open(
    envelope: Envelope,
    call: ToolCall,
    options: OpenApprovalOptions,
  ): Promise<PendingApproval> {
    const approvalId = this.ids.next();
    await this.approvals.insert({
      id: approvalId,
      userId: envelope.userId,
      sessionId: envelope.sessionId,
      toolCallId: options.toolCallId,
      status: "pending",
      decidedBy: null,
      decidedAt: null,
      createdAt: this.clock.now().toISOString(),
    });
    const decision = new Promise<ApprovalDecision>((resolve) => {
      const finish = (status: Decided): void => void this.finish(approvalId, status);
      const timer = setTimeout(() => finish("timed_out"), options.timeoutMs);
      const onAbort = (): void => finish("denied");
      const stop = (): void => {
        clearTimeout(timer);
        options.signal.removeEventListener("abort", onAbort);
      };
      options.signal.addEventListener("abort", onAbort, { once: true });
      this.waiting.set(approvalId, {
        envelope,
        toolCallId: options.toolCallId,
        settle: resolve,
        stop,
      });
      if (options.signal.aborted) onAbort();
    });
    return { approvalId, decision };
  }

  public async answer(
    scope: ApprovalScope,
    approvalId: string,
    decision: ApprovalDecision,
  ): Promise<AnswerOutcome> {
    const record = await this.approvals.findById(scope.userId, approvalId);
    if (record === null || record.sessionId !== scope.sessionId) {
      return "not_found";
    }
    const decided = await this.finish(approvalId, decision, scope.userId);
    return decided ? "decided" : "already_decided";
  }

  /** Startup: denies every Approval a previous process left pending. Returns how many. */
  public async recover(): Promise<number> {
    const decidedAt = this.clock.now().toISOString();
    const denied = await this.approvals.denyAllPending(decidedAt);
    for (const record of denied) await this.auditDecision(record, "denied", decidedAt);
    return denied.length;
  }

  /** Decides once. False when it was already decided (answer raced a timeout, abort or restart). */
  private async finish(
    approvalId: string,
    status: Decided,
    decidedBy: string | null = null,
  ): Promise<boolean> {
    const entry = this.waiting.get(approvalId);
    if (entry === undefined) return false;
    // Claim the entry first so a second caller cannot decide it while the row is being written.
    this.waiting.delete(approvalId);
    entry.stop();
    const { envelope } = entry;
    const decidedAt = this.clock.now().toISOString();
    let result: ApprovalDecision = "denied";
    try {
      const stored = await this.approvals.decide(envelope.userId, approvalId, {
        status,
        decidedBy,
        decidedAt,
      });
      if (!stored) return false;
      await this.auditDecision(
        {
          id: approvalId,
          userId: envelope.userId,
          sessionId: envelope.sessionId,
          toolCallId: entry.toolCallId,
        },
        status,
        decidedAt,
        envelope,
      );
      if (status === "timed_out")
        await this.publishTimeout(envelope, approvalId, entry.toolCallId, decidedAt);
      if (status === "approved") result = "approved";
      return true;
    } finally {
      // Settle last, so the row and the audit entry exist before the Loop acts on the decision.
      // A failed write still denies: nothing runs without a recorded approval.
      entry.settle(result);
    }
  }

  private async auditDecision(
    record: Pick<ApprovalRecord, "id" | "userId" | "sessionId" | "toolCallId">,
    status: Decided,
    occurredAt: string,
    envelope?: Envelope,
  ): Promise<void> {
    await this.audit.append({
      envelope: envelope ?? {
        userId: record.userId,
        sessionId: record.sessionId,
        traceId: `approval:${record.id}`,
        principal: "user",
      },
      action: "approval.decided",
      payloadHash: await sha256Hex(`${record.id}:${status}`),
      occurredAt,
    });
  }

  private publishTimeout(
    envelope: Envelope,
    approvalId: string,
    toolCallId: string,
    occurredAt: string,
  ): Promise<void> {
    return this.events.publish({
      type: "approval.timed_out",
      envelope,
      occurredAt,
      payload: { approvalId, toolCallId },
    });
  }
}
