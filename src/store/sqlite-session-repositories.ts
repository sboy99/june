import type { IMessageRepository, ISessionRepository, Message, NewJob, Session } from "@june/core";
import { and, eq, sql } from "drizzle-orm";
import type { JuneDb } from "./june-db.ts";
import { jobs, messages, sessions, users } from "./schema.ts";

/** Users table access; the configured user is upserted at API start. */
export class SqliteUserRepository {
  constructor(private readonly db: JuneDb) {}

  async upsert(userId: string, createdAt: string): Promise<void> {
    this.db.orm.insert(users).values({ id: userId, createdAt }).onConflictDoNothing().run();
  }
}

export class SqliteSessionRepository implements ISessionRepository {
  constructor(private readonly db: JuneDb) {}

  async insert(session: Session): Promise<void> {
    this.db.orm.insert(sessions).values(session).run();
  }

  async findById(userId: string, sessionId: string): Promise<Session | null> {
    const row = this.db.orm
      .select()
      .from(sessions)
      .where(and(eq(sessions.id, sessionId), eq(sessions.userId, userId)))
      .get();
    return row ?? null;
  }
}

export class SqliteMessageRepository implements IMessageRepository {
  constructor(private readonly db: JuneDb) {}

  async insert(message: Message, job?: NewJob): Promise<void> {
    this.db.transaction(() => {
      this.db.orm
        .insert(messages)
        .values({ ...message, redactions: [...message.redactions] })
        .run();
      if (job) {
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
    });
  }

  async listBySession(userId: string, sessionId: string): Promise<readonly Message[]> {
    return this.db.orm
      .select()
      .from(messages)
      .where(and(eq(messages.sessionId, sessionId), eq(messages.userId, userId)))
      .orderBy(messages.createdAt, sql`rowid`)
      .all();
  }
}
