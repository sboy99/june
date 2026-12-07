import type { Envelope } from "./envelope.ts";

/** Stage 1 audit actions; `AuditEntry.action` stays open for earlier stages. */
export type Stage1AuditAction = "gate.redacted" | "gate.denied" | "model.fallback" | "turn.aborted";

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
