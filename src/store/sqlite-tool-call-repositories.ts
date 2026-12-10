import type {
  ApprovalDecisionUpdate,
  ApprovalRecord,
  IApprovalRepository,
  IToolCallRepository,
  ToolCallOutcome,
  ToolCallRecord,
} from "@june/core";
import { and, eq, sql } from "drizzle-orm";

import type { JuneDb } from "./june-db.ts";
import { approvals, toolCalls } from "./schema.ts";

export class SqliteToolCallRepository implements IToolCallRepository {
  constructor(private readonly db: JuneDb) {}

  public async insert(record: ToolCallRecord): Promise<void> {
    this.db.orm
      .insert(toolCalls)
      .values({ ...record, args: { ...record.args } })
      .run();
  }

  public async recordOutcome(
    userId: string,
    id: string,
    outcome: ToolCallOutcome,
  ): Promise<boolean> {
    const result = this.db.orm
      .update(toolCalls)
      .set(outcome)
      .where(and(eq(toolCalls.id, id), eq(toolCalls.userId, userId)))
      .returning({ id: toolCalls.id })
      .all();
    return result.length > 0;
  }

  public async findById(userId: string, id: string): Promise<ToolCallRecord | null> {
    const row = this.db.orm
      .select()
      .from(toolCalls)
      .where(and(eq(toolCalls.id, id), eq(toolCalls.userId, userId)))
      .get();
    return row ?? null;
  }

  public async listBySession(
    userId: string,
    sessionId: string,
  ): Promise<readonly ToolCallRecord[]> {
    return this.db.orm
      .select()
      .from(toolCalls)
      .where(and(eq(toolCalls.sessionId, sessionId), eq(toolCalls.userId, userId)))
      .orderBy(toolCalls.createdAt, sql`rowid`)
      .all();
  }
}

export class SqliteApprovalRepository implements IApprovalRepository {
  constructor(private readonly db: JuneDb) {}

  public async insert(record: ApprovalRecord): Promise<void> {
    this.db.orm.insert(approvals).values(record).run();
  }

  public async decide(
    userId: string,
    id: string,
    update: ApprovalDecisionUpdate,
  ): Promise<boolean> {
    const result = this.db.orm
      .update(approvals)
      .set(update)
      .where(
        and(eq(approvals.id, id), eq(approvals.userId, userId), eq(approvals.status, "pending")),
      )
      .returning({ id: approvals.id })
      .all();
    return result.length > 0;
  }

  public async findById(userId: string, id: string): Promise<ApprovalRecord | null> {
    const row = this.db.orm
      .select()
      .from(approvals)
      .where(and(eq(approvals.id, id), eq(approvals.userId, userId)))
      .get();
    return row ?? null;
  }

  public async listBySession(
    userId: string,
    sessionId: string,
  ): Promise<readonly ApprovalRecord[]> {
    return this.db.orm
      .select()
      .from(approvals)
      .where(and(eq(approvals.sessionId, sessionId), eq(approvals.userId, userId)))
      .orderBy(approvals.createdAt, sql`rowid`)
      .all();
  }

  public async denyAllPending(decidedAt: string): Promise<readonly ApprovalRecord[]> {
    return this.db.orm
      .update(approvals)
      .set({ status: "denied", decidedBy: null, decidedAt })
      .where(eq(approvals.status, "pending"))
      .returning()
      .all();
  }
}
