import type {
  ISessionReader,
  Message,
  SessionListing,
  SessionPosition,
  ToolCallRecord,
} from "@june/core";
import { and, desc, eq, inArray, ne, sql } from "drizzle-orm";

import type { JuneDb } from "./june-db.ts";
import { messages, sessions, toolCalls } from "./schema.ts";

const LAST_ACTIVITY = sql<string>`coalesce((select max(m.created_at) from messages m where m.session_id = sessions.id), sessions.created_at)`;
const LAST_MESSAGE_KIND = sql<
  string | null
>`(select m.kind from messages m where m.session_id = sessions.id order by m.created_at desc, m.rowid desc limit 1)`;
const FIRST_USER_MESSAGE = sql<
  string | null
>`(select m.content from messages m where m.session_id = sessions.id and m.role = 'user' order by m.created_at, m.rowid limit 1)`;

export class SqliteSessionReader implements ISessionReader {
  constructor(private readonly db: JuneDb) {}

  public async listSessions(
    userId: string,
    { after, limit }: { readonly after: SessionPosition | null; readonly limit: number },
  ): Promise<readonly SessionListing[]> {
    const following = after
      ? sql`(${LAST_ACTIVITY}, ${sessions.id}) < (${after.lastActivityAt}, ${after.id})`
      : undefined;
    const rows = this.db.orm
      .select({
        lastMessageKind: LAST_MESSAGE_KIND,
        id: sessions.id,
        lastActivityAt: LAST_ACTIVITY,
        firstUserMessage: FIRST_USER_MESSAGE,
      })
      .from(sessions)
      .where(and(eq(sessions.userId, userId), ne(sessions.channel, "scheduler"), following))
      .orderBy(desc(LAST_ACTIVITY), desc(sessions.id))
      .limit(limit)
      .all();
    return rows.map(({ lastMessageKind, ...row }) => ({
      ...row,
      failed: lastMessageKind === "error",
    }));
  }

  public async listMessagesNewestFirst(
    userId: string,
    sessionId: string,
    { beforeId, limit }: { readonly beforeId: string | null; readonly limit: number },
  ): Promise<readonly Message[] | null> {
    const scope = and(eq(messages.sessionId, sessionId), eq(messages.userId, userId));
    if (beforeId !== null) {
      const found = this.db.orm
        .select({ id: messages.id })
        .from(messages)
        .where(and(scope, eq(messages.id, beforeId)))
        .get();
      if (!found) return null;
    }
    const older =
      beforeId === null
        ? undefined
        : sql`(${messages.createdAt}, messages.rowid) < (select c.created_at, c.rowid from messages c where c.id = ${beforeId})`;
    return this.db.orm
      .select()
      .from(messages)
      .where(and(scope, older))
      .orderBy(desc(messages.createdAt), sql`rowid desc`)
      .limit(limit)
      .all();
  }

  public async listMessagesByTrace(
    userId: string,
    sessionId: string,
    traceIds: readonly string[],
  ): Promise<readonly Message[]> {
    return this.db.orm
      .select()
      .from(messages)
      .where(
        and(
          eq(messages.sessionId, sessionId),
          eq(messages.userId, userId),
          inArray(messages.traceId, [...traceIds]),
        ),
      )
      .orderBy(messages.createdAt, sql`rowid`)
      .all();
  }

  public async listToolCalls(
    userId: string,
    sessionId: string,
    turnIds: readonly string[],
  ): Promise<readonly ToolCallRecord[]> {
    return this.db.orm
      .select()
      .from(toolCalls)
      .where(
        and(
          eq(toolCalls.sessionId, sessionId),
          eq(toolCalls.userId, userId),
          inArray(toolCalls.messageId, [...turnIds]),
        ),
      )
      .orderBy(toolCalls.createdAt, sql`rowid`)
      .all();
  }
}
