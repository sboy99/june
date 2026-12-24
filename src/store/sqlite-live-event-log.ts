import type { ILiveEventLog, LiveEventRecord } from "@june/core";
import { and, asc, eq, gt, lt, max } from "drizzle-orm";

import type { JuneDb } from "./june-db.ts";
import { liveEvents } from "./schema.ts";

export class SqliteLiveEventLog implements ILiveEventLog {
  constructor(private readonly db: JuneDb) {}

  public async latest(): Promise<number> {
    const row = this.db.orm
      .select({ seq: max(liveEvents.seq) })
      .from(liveEvents)
      .get();
    return row?.seq ?? 0;
  }

  public async after(
    userId: string,
    seq: number,
    limit: number,
  ): Promise<readonly LiveEventRecord[]> {
    return this.db.orm
      .select({ seq: liveEvents.seq, type: liveEvents.type, payload: liveEvents.payload })
      .from(liveEvents)
      .where(and(eq(liveEvents.userId, userId), gt(liveEvents.seq, seq)))
      .orderBy(asc(liveEvents.seq))
      .limit(limit)
      .all();
  }

  public async prune(before: number): Promise<number> {
    return this.db.orm
      .delete(liveEvents)
      .where(lt(liveEvents.createdAt, before))
      .returning({ seq: liveEvents.seq })
      .all().length;
  }
}
