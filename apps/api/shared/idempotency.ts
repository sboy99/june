import type { IClock } from "@june/core";
import { InboundDeduper } from "@june/inbound";
import { type JuneDb, SqliteIdempotencyStore } from "@june/store";

/** An `InboundDeduper` over the database's idempotency keys. */
export function createInboundDeduper(db: JuneDb, clock: IClock, ttlMs: number): InboundDeduper {
  return new InboundDeduper(new SqliteIdempotencyStore(db), clock, { ttlMs });
}
