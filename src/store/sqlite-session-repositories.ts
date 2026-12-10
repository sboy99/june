import type {
  IMessageLog,
  IMessageRepository,
  ISessionRepository,
  Message,
  NewJob,
  Session,
} from "@june/core";
import { and, eq, gt, sql } from "drizzle-orm";

import type { JuneDb } from "./june-db.ts";
import { jobs, messages, sessions, users } from "./schema.ts";

/** Users table access; the configured user is upserted at API start. */
export class SqliteUserRepository {
  constructor(private readonly db: JuneDb) {}

  public async upsert(userId: string, createdAt: string): Promise<void> {
    this.db.orm.insert(users).values({ id: userId, createdAt }).onConflictDoNothing().run();
  }
}

export class SqliteSessionRepository implements ISessionRepository {
  constructor(private readonly db: JuneDb) {}

  public async insert(session: Session): Promise<void> {
    this.db.orm.insert(sessions).values(session).run();
  }

  public async findById(userId: string, sessionId: string): Promise<Session | null> {
    const row = this.db.orm
      .select()
      .from(sessions)
      .where(and(eq(sessions.id, sessionId), eq(sessions.userId, userId)))
      .get();
    return row ?? null;
  }
}

export class SqliteMessageRepository implements IMessageRepository, IMessageLog {
  constructor(private readonly db: JuneDb) {}

  public async insert(message: Message, job?: NewJob | readonly NewJob[]): Promise<void> {
    this.db.transaction(() => {
      this.db.orm
        .insert(messages)
        .values({ ...message, redactions: [...message.redactions] })
        .run();
      for (const queued of job === undefined ? [] : Array.isArray(job) ? job : [job]) {
        this.db.orm
          .insert(jobs)
          .values({
            id: queued.id,
            kind: queued.kind,
            payload: queued.payload,
            maxAttempts: queued.maxAttempts,
            runAt: queued.runAt,
            createdAt: queued.now,
            updatedAt: queued.now,
          })
          .onConflictDoNothing()
          .run();
      }
    });
  }

  public async listBySession(userId: string, sessionId: string): Promise<readonly Message[]> {
    return this.db.orm
      .select()
      .from(messages)
      .where(and(eq(messages.sessionId, sessionId), eq(messages.userId, userId)))
      .orderBy(messages.createdAt, sql`rowid`)
      .all();
  }

  public async listChatSince(
    userId: string,
    since: string | null,
    limit: number,
  ): Promise<readonly Message[]> {
    const scope = and(
      eq(messages.userId, userId),
      eq(messages.kind, "chat"),
      since === null ? undefined : gt(messages.createdAt, since),
    );
    return this.db.orm
      .select()
      .from(messages)
      .where(scope)
      .orderBy(messages.createdAt, sql`rowid`)
      .limit(limit)
      .all();
  }

  public async listUserIds(): Promise<readonly string[]> {
    return this.db.orm
      .selectDistinct({ userId: messages.userId })
      .from(messages)
      .where(eq(messages.kind, "chat"))
      .all()
      .map((row) => row.userId);
  }
}
