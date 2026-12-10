import type {
  ApprovalDecisionUpdate,
  ApprovalRecord,
  IApprovalRepository,
  IToolCallRepository,
  ToolCallOutcome,
  ToolCallRecord,
} from "@june/core";

/** In-memory fake of the tool call repository, for unit tests and hard Evals. */
export class InMemoryToolCallRepository implements IToolCallRepository {
  private records: readonly ToolCallRecord[] = [];

  public async insert(record: ToolCallRecord): Promise<void> {
    this.records = [...this.records, record];
  }

  public async recordOutcome(
    userId: string,
    id: string,
    outcome: ToolCallOutcome,
  ): Promise<boolean> {
    const found = this.records.some((r) => r.id === id && r.userId === userId);
    this.records = this.records.map((r) =>
      r.id === id && r.userId === userId ? { ...r, ...outcome } : r,
    );
    return found;
  }

  public async findById(userId: string, id: string): Promise<ToolCallRecord | null> {
    return this.records.find((r) => r.id === id && r.userId === userId) ?? null;
  }

  public async listBySession(
    userId: string,
    sessionId: string,
  ): Promise<readonly ToolCallRecord[]> {
    return this.records.filter((r) => r.sessionId === sessionId && r.userId === userId);
  }
}

/** In-memory fake of the approval repository, for unit tests and hard Evals. */
export class InMemoryApprovalRepository implements IApprovalRepository {
  private records: readonly ApprovalRecord[] = [];

  public async insert(record: ApprovalRecord): Promise<void> {
    this.records = [...this.records, record];
  }

  public async decide(
    userId: string,
    id: string,
    update: ApprovalDecisionUpdate,
  ): Promise<boolean> {
    const target = this.records.find((r) => r.id === id && r.userId === userId);
    if (!target || target.status !== "pending") return false;
    this.records = this.records.map((r) => (r === target ? { ...r, ...update } : r));
    return true;
  }

  public async findById(userId: string, id: string): Promise<ApprovalRecord | null> {
    return this.records.find((r) => r.id === id && r.userId === userId) ?? null;
  }

  public async listBySession(
    userId: string,
    sessionId: string,
  ): Promise<readonly ApprovalRecord[]> {
    return this.records.filter((r) => r.sessionId === sessionId && r.userId === userId);
  }

  public async denyAllPending(decidedAt: string): Promise<readonly ApprovalRecord[]> {
    const pending = this.records.filter((r) => r.status === "pending");
    const update = { status: "denied", decidedBy: null, decidedAt } as const;
    this.records = this.records.map((r) => (r.status === "pending" ? { ...r, ...update } : r));
    return pending.map((r) => ({ ...r, ...update }));
  }
}
