import type { ToolVerdict } from "./policy.ts";

/** A Tool call as stored. `args` and `output` are redacted and capped, never raw. */
export interface ToolCallRecord {
  readonly id: string;
  readonly userId: string;
  readonly sessionId: string;
  /** The Turn's assistant message; the Turn id until that message is stored. */
  readonly messageId: string;
  /** The parent's `delegate_task` call when a sub-agent made this call; else null. */
  readonly parentToolCallId: string | null;
  readonly callId: string;
  readonly tool: string;
  readonly args: Readonly<Record<string, unknown>>;
  readonly verdict: ToolVerdict;
  /** Null until the call has run, or when it never ran. */
  readonly ok: boolean | null;
  readonly output: string | null;
  readonly costUsd: number;
  readonly traceId: string;
  readonly createdAt: string;
}

export type ApprovalStatus = "pending" | "approved" | "denied" | "timed_out";

export interface ApprovalRecord {
  readonly id: string;
  readonly userId: string;
  readonly sessionId: string;
  readonly toolCallId: string;
  readonly status: ApprovalStatus;
  readonly decidedBy: string | null;
  readonly decidedAt: string | null;
  readonly createdAt: string;
}

export interface ToolCallOutcome {
  readonly ok: boolean;
  readonly output: string;
  readonly costUsd: number;
}

/** Data access for tool calls, scoped by `userId`. */
export interface IToolCallRepository {
  insert(record: ToolCallRecord): Promise<void>;
  /** Records the result of a call that ran. Returns false when no such call exists for the user. */
  recordOutcome(userId: string, id: string, outcome: ToolCallOutcome): Promise<boolean>;
  findById(userId: string, id: string): Promise<ToolCallRecord | null>;
  listBySession(userId: string, sessionId: string): Promise<readonly ToolCallRecord[]>;
}

export interface ApprovalDecisionUpdate {
  readonly status: Exclude<ApprovalStatus, "pending">;
  readonly decidedBy: string | null;
  readonly decidedAt: string;
}

/** Data access for approvals, scoped by `userId`. */
export interface IApprovalRepository {
  insert(record: ApprovalRecord): Promise<void>;
  /** Decides a pending approval. Returns false when it is unknown, belongs to another user, or is already decided. */
  decide(userId: string, id: string, update: ApprovalDecisionUpdate): Promise<boolean>;
  findById(userId: string, id: string): Promise<ApprovalRecord | null>;
  listBySession(userId: string, sessionId: string): Promise<readonly ApprovalRecord[]>;
  /** Startup recovery, across users: every pending approval becomes `denied`, because a restart loses the waiting Loop. Returns what it denied. */
  denyAllPending(decidedAt: string): Promise<readonly ApprovalRecord[]>;
}
