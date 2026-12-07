import type { Envelope } from "./envelope.ts";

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
