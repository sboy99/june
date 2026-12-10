import type { IJobStore, JobRecord, NewJob } from "@june/core";
import { and, eq, gt, inArray, isNotNull, lte, or, sql } from "drizzle-orm";

import type { JuneDb } from "./june-db.ts";
import { jobs } from "./schema.ts";

type JobRow = typeof jobs.$inferSelect;

const toRecord = (row: JobRow): JobRecord => ({
  id: row.id,
  kind: row.kind,
  payload: row.payload,
  status: row.status,
  attempts: row.attempts,
  maxAttempts: row.maxAttempts,
  runAt: row.runAt,
  leaseUntil: row.leaseUntil,
  lastError: row.lastError,
});

/** Job persistence over the `jobs` table. Claiming is one immediate transaction. */
export class SqliteJobStore implements IJobStore {
  constructor(private readonly db: JuneDb) {}

  public async insert(job: NewJob): Promise<JobRecord> {
    const row = this.db.orm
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
      .returning()
      .get();
    return toRecord(row);
  }

  public async claimNext(now: number, leaseUntil: number): Promise<JobRecord | null> {
    return this.db.orm.transaction(
      (tx) => {
        const due = or(
          and(eq(jobs.status, "pending"), lte(jobs.runAt, now)),
          and(
            eq(jobs.status, "running"),
            isNotNull(jobs.leaseUntil),
            lte(jobs.leaseUntil, now),
            gt(jobs.maxAttempts, jobs.attempts),
          ),
        );
        const candidate = tx
          .select()
          .from(jobs)
          .where(due)
          .orderBy(jobs.runAt, jobs.createdAt)
          .limit(1)
          .get();
        if (!candidate) return null;
        const claimed = tx
          .update(jobs)
          .set({
            status: "running",
            attempts: sql`${jobs.attempts} + 1`,
            leaseUntil,
            updatedAt: now,
          })
          .where(eq(jobs.id, candidate.id))
          .returning()
          .get();
        return claimed ? toRecord(claimed) : null;
      },
      { behavior: "immediate" },
    );
  }

  public async markDone(id: string, now: number): Promise<void> {
    this.db.orm
      .update(jobs)
      .set({ status: "done", leaseUntil: null, updatedAt: now })
      .where(and(eq(jobs.id, id), eq(jobs.status, "running")))
      .run();
  }

  public async markFailed(
    id: string,
    now: number,
    error: string,
    retryAt: number | null,
  ): Promise<void> {
    this.db.orm
      .update(jobs)
      .set({
        status: retryAt === null ? "failed" : "pending",
        runAt: retryAt ?? sql`${jobs.runAt}`,
        leaseUntil: null,
        lastError: error,
        updatedAt: now,
      })
      .where(and(eq(jobs.id, id), eq(jobs.status, "running")))
      .run();
  }

  public async get(id: string): Promise<JobRecord | null> {
    const row = this.db.orm.select().from(jobs).where(eq(jobs.id, id)).get();
    return row ? toRecord(row) : null;
  }

  public async releaseLeases(ids: readonly string[], now: number): Promise<void> {
    if (ids.length === 0) return;
    this.db.orm
      .update(jobs)
      .set({
        status: "pending",
        leaseUntil: null,
        attempts: sql`max(${jobs.attempts} - 1, 0)`,
        updatedAt: now,
      })
      .where(and(inArray(jobs.id, [...ids]), eq(jobs.status, "running")))
      .run();
  }
}
