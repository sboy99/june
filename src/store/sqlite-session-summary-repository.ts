import type { ISessionSummaryRepository, SessionSummary } from "@june/core";
import { and, eq } from "drizzle-orm";

import type { JuneDb } from "./june-db.ts";
import { sessionSummaries } from "./schema.ts";

/** The `session_summaries` table: one row per Session, scoped to its user. */
export class SqliteSessionSummaryRepository implements ISessionSummaryRepository {
  constructor(private readonly db: JuneDb) {}

  public async find(userId: string, sessionId: string): Promise<SessionSummary | null> {
    const row = this.db.orm
      .select()
      .from(sessionSummaries)
      .where(and(eq(sessionSummaries.sessionId, sessionId), eq(sessionSummaries.userId, userId)))
      .get();
    return row ?? null;
  }

  public async save(summary: SessionSummary): Promise<void> {
    const { throughTurnId, content, updatedAt } = summary;
    this.db.orm
      .insert(sessionSummaries)
      .values(summary)
      .onConflictDoUpdate({
        target: sessionSummaries.sessionId,
        set: { throughTurnId, content, updatedAt },
      })
      .run();
  }
}
