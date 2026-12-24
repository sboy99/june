import { SPAN_ATTRIBUTE, SPAN_NAME } from "@june/core";
import { and, eq, sql } from "drizzle-orm";

import type { JuneDb } from "./june-db.ts";
import { auditLog, traceSpans } from "./schema.ts";

/** A Gate's denial in the audit log (`GuardPipeline`); which Gate is what the spans say. */
const GATE_DENIED = "gate.denied";

const GATE1_DENIED_PATH = `$."${SPAN_ATTRIBUTE.gate1Verdict}"`;

/**
 * The audit rows of a user's inputs that Gate 1 blocked. No message is stored for one, so the audit
 * row is what says whose its trace is (ADR-0017).
 */
export const blockedByGate1 = (db: JuneDb, userId: string) =>
  and(
    eq(auditLog.userId, userId),
    eq(auditLog.action, GATE_DENIED),
    sql`${auditLog.traceId} IN (${db.orm
      .select({ traceId: traceSpans.traceId })
      .from(traceSpans)
      .where(
        and(
          eq(traceSpans.name, SPAN_NAME.gate1),
          sql`json_extract(${traceSpans.attributes}, ${GATE1_DENIED_PATH}) = 'deny'`,
        ),
      )})`,
  );
