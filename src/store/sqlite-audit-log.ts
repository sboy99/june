import type { AuditEntry, IAuditLog } from "@june/core";

import type { JuneDb } from "./june-db.ts";
import { auditLog } from "./schema.ts";

/** Append-only audit log; stores the payload hash, never the payload. */
export class SqliteAuditLog implements IAuditLog {
  constructor(private readonly db: JuneDb) {}

  public async append(entry: AuditEntry): Promise<void> {
    this.db.orm
      .insert(auditLog)
      .values({
        userId: entry.envelope.userId,
        sessionId: entry.envelope.sessionId,
        traceId: entry.envelope.traceId,
        principal: entry.envelope.principal,
        action: entry.action,
        payloadHash: entry.payloadHash,
        occurredAt: entry.occurredAt,
      })
      .run();
  }
}
