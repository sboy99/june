import type { Envelope } from "./envelope.ts";

/** Stage 1 audit actions; `AuditEntry.action` stays open for earlier stages. */
export type Stage1AuditAction = "gate.redacted" | "gate.denied" | "model.fallback" | "turn.aborted";

/** Stage 2 audit actions, written by Gate 2, the Approval pause and the Loop. */
export type Stage2AuditAction =
  | "tool.allowed"
  | "tool.denied"
  | "tool.asked"
  | "approval.decided"
  | "loop.stopped";

/** Stage 3 audit actions, written by the Memory writer, the viewer and re-index. */
export type Stage3AuditAction = "memory.written" | "memory.denied" | "memory.forgotten" | "memory.reindexed";

/** Stage 4 audit actions, written by the scheduler and the Run handler. */
export type Stage4AuditAction = "schedule.missed" | "schedule.invalid" | "run.skipped";

export interface AuditEntry {
  readonly envelope: Envelope;
  readonly action: string;
  /** Hash only; raw payloads are never audited. */
  readonly payloadHash: string;
  readonly occurredAt: string;
}

/** Append-only. */
export interface IAuditLog {
  append(entry: AuditEntry): Promise<void>;
}
