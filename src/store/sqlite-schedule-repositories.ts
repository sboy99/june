import { scheduleName } from "@june/contracts/schedules";
import type {
  IRunRepository,
  IScheduleRepository,
  Run,
  RunFilter,
  RunOutcome,
  Schedule,
  ScheduleChanges,
  ScheduleStatus,
  ScheduleUpdateResult,
} from "@june/core";
import { and, desc, eq, lte, sql } from "drizzle-orm";

import type { JuneDb } from "./june-db.ts";
import { runs, schedules } from "./schema.ts";

/** `name` is null on rows written before the column existed. */
const toSchedule = (row: typeof schedules.$inferSelect): Schedule => ({
  ...row,
  name: row.name ?? scheduleName(row.prompt),
});

export class SqliteScheduleRepository implements IScheduleRepository {
  constructor(private readonly db: JuneDb) {}

  public async insert(schedule: Schedule): Promise<void> {
    this.db.orm.insert(schedules).values(schedule).run();
  }

  public async findById(userId: string, id: string): Promise<Schedule | null> {
    const row = this.db.orm
      .select()
      .from(schedules)
      .where(and(eq(schedules.id, id), eq(schedules.userId, userId)))
      .get();
    return row ? toSchedule(row) : null;
  }

  public async listByUser(userId: string): Promise<readonly Schedule[]> {
    return this.db.orm
      .select()
      .from(schedules)
      .where(eq(schedules.userId, userId))
      .orderBy(schedules.createdAt, sql`rowid`)
      .all()
      .map(toSchedule);
  }

  public async insertIfUnderLimit(schedule: Schedule, maxActive: number): Promise<boolean> {
    // No await between the count and the insert: the synchronous driver makes the pair atomic.
    if (this.countActive(schedule.userId) >= maxActive) return false;
    this.db.orm.insert(schedules).values(schedule).run();
    return true;
  }

  public async delete(userId: string, id: string): Promise<boolean> {
    const result = this.db.orm
      .delete(schedules)
      .where(and(eq(schedules.id, id), eq(schedules.userId, userId)))
      .returning({ id: schedules.id })
      .all();
    return result.length > 0;
  }

  public async setStatus(userId: string, id: string, status: ScheduleStatus): Promise<boolean> {
    return this.write(userId, id, { status });
  }

  public async update(
    userId: string,
    id: string,
    changes: ScheduleChanges,
    maxActive: number,
  ): Promise<ScheduleUpdateResult> {
    // No await until the write: the synchronous driver makes the check and write atomic.
    const current = this.db.orm
      .select({ status: schedules.status })
      .from(schedules)
      .where(and(eq(schedules.id, id), eq(schedules.userId, userId)))
      .get();
    if (!current) return "not_found";
    const resumes = changes.status === "active" && current.status !== "active";
    if (resumes && this.countActive(userId) >= maxActive) return "at_limit";
    return this.write(userId, id, changes) ? "updated" : "not_found";
  }

  private countActive(userId: string): number {
    const row = this.db.orm
      .select({ count: sql<number>`count(*)` })
      .from(schedules)
      .where(and(eq(schedules.userId, userId), eq(schedules.status, "active")))
      .get();
    return row?.count ?? 0;
  }

  private write(userId: string, id: string, changes: ScheduleChanges): boolean {
    const result = this.db.orm
      .update(schedules)
      .set(changes)
      .where(and(eq(schedules.id, id), eq(schedules.userId, userId)))
      .returning({ id: schedules.id })
      .all();
    return result.length > 0;
  }

  public async listDue(now: string): Promise<readonly Schedule[]> {
    return this.db.orm
      .select()
      .from(schedules)
      .where(and(eq(schedules.status, "active"), lte(schedules.nextRunAt, now)))
      .orderBy(schedules.nextRunAt, sql`rowid`)
      .all()
      .map(toSchedule);
  }
}

export class SqliteRunRepository implements IRunRepository {
  constructor(private readonly db: JuneDb) {}

  public async insert(run: Run): Promise<void> {
    this.db.orm.insert(runs).values(run).run();
  }

  public async findById(userId: string, id: string): Promise<Run | null> {
    const row = this.db.orm
      .select()
      .from(runs)
      .where(and(eq(runs.id, id), eq(runs.userId, userId)))
      .get();
    return row ?? null;
  }

  public async listByUser(
    userId: string,
    { scheduleId, status, limit }: RunFilter = {},
  ): Promise<readonly Run[]> {
    const query = this.db.orm
      .select()
      .from(runs)
      .where(
        and(
          eq(runs.userId, userId),
          scheduleId === undefined ? undefined : eq(runs.scheduleId, scheduleId),
          status === undefined ? undefined : eq(runs.status, status),
        ),
      )
      .orderBy(desc(runs.startedAt), sql`rowid desc`);
    return limit === undefined ? query.all() : query.limit(limit).all();
  }

  public async finish(userId: string, id: string, outcome: RunOutcome): Promise<boolean> {
    const result = this.db.orm
      .update(runs)
      .set(outcome)
      .where(and(eq(runs.id, id), eq(runs.userId, userId), eq(runs.status, "running")))
      .returning({ id: runs.id })
      .all();
    return result.length > 0;
  }
}
