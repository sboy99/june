import type { IUserDataSource } from "@june/core";
import { eq, getTableName, type SQL, sql } from "drizzle-orm";
import type { SQLiteColumn, SQLiteTable } from "drizzle-orm/sqlite-core";

import type { JuneDb } from "./june-db.ts";
import {
  affect,
  apiTokens,
  approvals,
  auditLog,
  feedback,
  idempotencyKeys,
  jobs,
  liveEvents,
  messages,
  reflectionRuns,
  runs,
  schedules,
  sessions,
  sessionSummaries,
  skillInjections,
  skills,
  skillVersions,
  toolCalls,
  traceSpans,
  users,
} from "./schema.ts";
import { blockedByGate1 } from "./trace-ownership.ts";

/** One table of a source and how to find the user's rows in it. */
interface TableSpec {
  readonly table: SQLiteTable;
  readonly owned: (userId: string) => SQL;
  /** Row properties left out of the export (secrets, never user content). */
  readonly hide?: readonly string[];
  /** Rows June derives from the user's data: deleted with it, but left out of the delete count. */
  readonly uncounted?: boolean;
}

const byColumn = (column: SQLiteColumn) => (userId: string) => eq(column, userId);

/** Jobs have no `user_id` column; the user is in the JSON payload. `memory.reindex` jobs name no user and are never matched. */
const byPayloadUser = (userId: string): SQL =>
  sql`json_extract(${jobs.payload}, '$.userId') = ${userId}`;

/**
 * A repository family's rows in `june.db`. Tables are listed child first, so deletes honour the
 * foreign keys inside the family; the composition root orders families against each other.
 */
class TableRowsSource implements IUserDataSource {
  readonly tables: readonly string[];

  constructor(
    readonly name: string,
    private readonly db: JuneDb,
    private readonly specs: readonly TableSpec[],
  ) {
    this.tables = specs.map((spec) => getTableName(spec.table));
  }

  public async export(userId: string): Promise<Record<string, unknown[]>> {
    const entries = this.specs.map((spec) => {
      const rows = this.db.orm.select().from(spec.table).where(spec.owned(userId)).all();
      const visible = rows.map((row) =>
        Object.fromEntries(Object.entries(row).filter(([key]) => !spec.hide?.includes(key))),
      );
      return [getTableName(spec.table), visible] as const;
    });
    return Object.fromEntries(entries);
  }

  public async delete(userId: string): Promise<number> {
    let removed = 0;
    for (const spec of this.specs) {
      const rows = this.db.orm.delete(spec.table).where(spec.owned(userId)).returning().all();
      if (!spec.uncounted) removed += rows.length;
    }
    return removed;
  }
}

/**
 * Spans have no `user_id`: a user's are those of the traces their messages carry, and of their
 * inputs Gate 1 blocked (ADR-0017).
 */
const byOwnedTrace =
  (db: JuneDb) =>
  (userId: string): SQL =>
    sql`(${traceSpans.traceId} IN (SELECT ${messages.traceId} FROM ${messages} WHERE ${messages.userId} = ${userId})
      OR ${traceSpans.traceId} IN (SELECT ${auditLog.traceId} FROM ${auditLog} WHERE ${blockedByGate1(db, userId)}))`;

/** The stored spans of the user's Turns and Runs. It must run while their messages still exist. */
export const traceDataSource = (db: JuneDb): IUserDataSource =>
  new TableRowsSource("traces", db, [{ table: traceSpans, owned: byOwnedTrace(db) }]);

/** Approvals, then the Tool calls they point at. */
export const toolCallDataSource = (db: JuneDb): IUserDataSource =>
  new TableRowsSource("tool_calls", db, [
    { table: approvals, owned: byColumn(approvals.userId) },
    { table: toolCalls, owned: byColumn(toolCalls.userId) },
  ]);

/** Runs, then their Schedules. */
export const scheduleDataSource = (db: JuneDb): IUserDataSource =>
  new TableRowsSource("schedules", db, [
    { table: runs, owned: byColumn(runs.userId) },
    { table: schedules, owned: byColumn(schedules.userId) },
  ]);

/** Feedback, Affect and Reflection runs. */
export const learningDataSource = (db: JuneDb): IUserDataSource =>
  new TableRowsSource("learning", db, [
    { table: feedback, owned: byColumn(feedback.userId) },
    { table: affect, owned: byColumn(affect.userId) },
    { table: reflectionRuns, owned: byColumn(reflectionRuns.userId) },
  ]);

/** The Skill index rows. The Skill files live in git and go with their own source. */
export const skillDataSource = (db: JuneDb): IUserDataSource =>
  new TableRowsSource("skills", db, [
    { table: skillInjections, owned: byColumn(skillInjections.userId) },
    { table: skillVersions, owned: byColumn(skillVersions.userId) },
    { table: skills, owned: byColumn(skills.userId) },
  ]);

/** Queued, running and finished jobs that name the user in their payload. */
export const jobDataSource = (db: JuneDb): IUserDataSource =>
  new TableRowsSource("jobs", db, [{ table: jobs, owned: byPayloadUser }]);

/** API tokens (deleting a row revokes it; the hash is never exported) and Idempotency keys. */
export const inboundDataSource = (db: JuneDb): IUserDataSource =>
  new TableRowsSource("inbound", db, [
    { table: idempotencyKeys, owned: byColumn(idempotencyKeys.userId) },
    { table: apiTokens, owned: byColumn(apiTokens.userId), hide: ["tokenHash"] },
  ]);

/**
 * Messages, Session summaries and the change log, then the Sessions they belong to, then the user
 * row. Everything else points at Sessions, so this goes last, which also removes the change log
 * rows that deleting Memories wrote.
 */
export const conversationDataSource = (db: JuneDb): IUserDataSource =>
  new TableRowsSource("conversations", db, [
    { table: messages, owned: byColumn(messages.userId) },
    { table: sessionSummaries, owned: byColumn(sessionSummaries.userId) },
    { table: liveEvents, owned: byColumn(liveEvents.userId), uncounted: true },
    { table: sessions, owned: byColumn(sessions.userId) },
    { table: users, owned: byColumn(users.id) },
  ]);
