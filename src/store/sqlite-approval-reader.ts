import type {
  ApprovalListing,
  ApprovalListQuery,
  ApprovalStatus,
  IApprovalReader,
} from "@june/core";
import { and, desc, eq, inArray, sql } from "drizzle-orm";

import type { JuneDb } from "./june-db.ts";
import { approvals, toolCalls } from "./schema.ts";

/** What each stored status reads as. */
const SHOWN: Readonly<Record<ApprovalStatus, ApprovalListing["status"]>> = {
  pending: "pending",
  approved: "approved",
  denied: "denied",
  timed_out: "denied",
};

const storedAs = (status: ApprovalListing["status"]) =>
  approvals.status.enumValues.filter((stored) => SHOWN[stored] === status);

export class SqliteApprovalReader implements IApprovalReader {
  constructor(private readonly db: JuneDb) {}

  public async list(
    userId: string,
    { sessionId, status, limit }: ApprovalListQuery,
  ): Promise<readonly ApprovalListing[]> {
    const newest = this.db.orm
      .select({
        id: approvals.id,
        sessionId: approvals.sessionId,
        callId: toolCalls.callId,
        tool: toolCalls.tool,
        args: toolCalls.args,
        status: approvals.status,
        createdAt: approvals.createdAt,
      })
      .from(approvals)
      .innerJoin(toolCalls, eq(approvals.toolCallId, toolCalls.id))
      .where(
        and(
          eq(approvals.userId, userId),
          sessionId === undefined ? undefined : eq(approvals.sessionId, sessionId),
          status === undefined ? undefined : inArray(approvals.status, storedAs(status)),
        ),
      )
      .orderBy(desc(approvals.createdAt), desc(sql`${approvals}.rowid`))
      .limit(limit)
      .all();
    return newest.toReversed().map((row) => ({ ...row, status: SHOWN[row.status] }));
  }
}
