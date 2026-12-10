import type {
  IRunRepository,
  IScheduleRepository,
  Run,
  RunOutcome,
  Schedule,
  ScheduleStatus,
} from "@june/core";
import { and, desc, eq, lte, sql } from "drizzle-orm";

import type { JuneDb } from "./june-db.ts";
import { runs, schedules } from "./schema.ts";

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
    return row ?? null;
  }

  public async listByUser(userId: string): Promise<readonly Schedule[]> {
    return this.db.orm
      .select()
      .from(schedules)
      .where(eq(schedules.userId, userId))
      .orderBy(schedules.createdAt, sql`rowid`)
      .all();
  }

  public async insertIfUnderLimit(schedule: Schedule, maxActive: number): Promise<boolean> {
    // No await between the count and the insert: the synchronous driver makes the pair atomic.
    const row = this.db.orm
      .select({ count: sql<number>`count(*)` })
      .from(schedules)
      .where(and(eq(schedules.userId, schedule.userId), eq(schedules.status, "active")))
      .get();
    if ((row?.count ?? 0) >= maxActive) return false;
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

  public async setStatus(
    userId: string,
    id: string,
    status: ScheduleStatus,
    nextRunAt?: string,
  ): Promise<boolean> {
    const result = this.db.orm
      .update(schedules)
      .set(nextRunAt === undefined ? { status } : { status, nextRunAt })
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
      .all();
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

  public async listByUser(userId: string, scheduleId?: string): Promise<readonly Run[]> {
    const owned = eq(runs.userId, userId);
    return this.db.orm
      .select()
      .from(runs)
      .where(scheduleId === undefined ? owned : and(owned, eq(runs.scheduleId, scheduleId)))
      .orderBy(desc(runs.startedAt), sql`rowid desc`)
      .all();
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
