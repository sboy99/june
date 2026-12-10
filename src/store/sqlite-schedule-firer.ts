import type { IScheduleFirer, NewJob } from "@june/core";
import { and, eq } from "drizzle-orm";

import type { JuneDb } from "./june-db.ts";
import { jobs, schedules } from "./schema.ts";

/** Queues a Run Job and advances the Schedule in one transaction, so a crash cannot do one without the other. */
export class SqliteScheduleFirer implements IScheduleFirer {
  constructor(private readonly db: JuneDb) {}

  public async fire(
    scheduleId: string,
    expectedNextRunAt: string,
    nextRunAt: string,
    job: NewJob | null,
  ): Promise<boolean> {
    return this.db.transaction(() => {
      const moved = this.db.orm
        .update(schedules)
        .set({ nextRunAt })
        .where(
          and(
            eq(schedules.id, scheduleId),
            eq(schedules.status, "active"),
            eq(schedules.nextRunAt, expectedNextRunAt),
          ),
        )
        .returning({ id: schedules.id })
        .all();
      if (moved.length === 0) return false;
      if (job) this.insertJob(job);
      return true;
    });
  }

  private insertJob(job: NewJob): void {
    this.db.orm
      .insert(jobs)
      .values({
        id: job.id,
        kind: job.kind,
        payload: job.payload,
        maxAttempts: job.maxAttempts,
        runAt: job.runAt,
        createdAt: job.now,
        updatedAt: job.now,
      })
      .onConflictDoNothing()
      .run();
  }
}
