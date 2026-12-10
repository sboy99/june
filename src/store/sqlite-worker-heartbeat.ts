import type { IWorkerHeartbeat } from "@june/core";
import { max } from "drizzle-orm";

import type { JuneDb } from "./june-db.ts";
import { workerHeartbeat } from "./schema.ts";

/** The worker's heartbeat over the `worker_heartbeat` table. */
export class SqliteWorkerHeartbeat implements IWorkerHeartbeat {
  constructor(private readonly db: JuneDb) {}

  public async beat(workerId: string, nowMs: number): Promise<void> {
    this.db.orm
      .insert(workerHeartbeat)
      .values({ workerId, beatAt: nowMs })
      .onConflictDoUpdate({ target: workerHeartbeat.workerId, set: { beatAt: nowMs } })
      .run();
  }

  public async latest(): Promise<number | null> {
    const row = this.db.orm
      .select({ at: max(workerHeartbeat.beatAt) })
      .from(workerHeartbeat)
      .get();
    return row?.at ?? null;
  }
}
