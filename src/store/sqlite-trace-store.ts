import type { ISpanExporter, ITraceReader, SpanData, StoredTrace, TracedTurn } from "@june/core";
import { and, asc, desc, eq, exists, lt, sql } from "drizzle-orm";

import type { JuneDb } from "./june-db.ts";
import { messages, toolCalls, traceSpans } from "./schema.ts";

/** The stored spans: written as they end, read per user, pruned by age. */
export class SqliteTraceStore implements ISpanExporter, ITraceReader {
  constructor(private readonly db: JuneDb) {}

  public export(span: SpanData): void {
    this.db.orm
      .insert(traceSpans)
      .values({
        spanId: span.spanId,
        traceId: span.traceId,
        parentSpanId: span.parentSpanId ?? null,
        name: span.name,
        startMs: span.startTimeMs,
        endMs: span.endTimeMs,
        attributes: { ...span.attributes },
        error: span.status.code === "error" ? span.status.message : null,
      })
      .run();
  }

  public async listTurns(
    userId: string,
    filter: { readonly sessionId?: string; readonly limit: number },
  ): Promise<readonly TracedTurn[]> {
    const traced = this.db.orm
      .select({ one: sql`1` })
      .from(traceSpans)
      .where(eq(traceSpans.traceId, messages.traceId));
    return this.db.orm
      .select({
        traceId: messages.traceId,
        sessionId: messages.sessionId,
        prompt: messages.content,
        startedAt: messages.createdAt,
      })
      .from(messages)
      .where(
        and(
          eq(messages.userId, userId),
          eq(messages.role, "user"),
          filter.sessionId === undefined ? undefined : eq(messages.sessionId, filter.sessionId),
          exists(traced),
        ),
      )
      .orderBy(desc(messages.createdAt), desc(messages.id))
      .limit(filter.limit)
      .all();
  }

  public async getTrace(userId: string, traceId: string): Promise<StoredTrace | null> {
    const turn = this.db.orm
      .select({ role: messages.role, content: messages.content })
      .from(messages)
      .where(and(eq(messages.userId, userId), eq(messages.traceId, traceId)))
      .orderBy(asc(messages.createdAt))
      .all();
    if (turn.length === 0) return null;
    const rows = this.db.orm
      .select()
      .from(traceSpans)
      .where(eq(traceSpans.traceId, traceId))
      .orderBy(asc(traceSpans.startMs))
      .all();
    if (rows.length === 0) return null;
    const calls = this.db.orm
      .select({ recordId: toolCalls.id, args: toolCalls.args, output: toolCalls.output })
      .from(toolCalls)
      .where(and(eq(toolCalls.userId, userId), eq(toolCalls.traceId, traceId)))
      .all();
    return {
      spans: rows.map(toSpan),
      prompt: turn.find((m) => m.role === "user")?.content ?? "",
      reply: turn.find((m) => m.role === "assistant")?.content ?? null,
      toolCalls: calls,
    };
  }

  /** Deletes the spans that ended before `beforeMs` and returns how many. */
  public async prune(beforeMs: number): Promise<number> {
    return this.db.orm
      .delete(traceSpans)
      .where(lt(traceSpans.endMs, beforeMs))
      .returning({ spanId: traceSpans.spanId })
      .all().length;
  }
}

function toSpan({
  parentSpanId,
  startMs,
  endMs,
  error,
  ...row
}: typeof traceSpans.$inferSelect): SpanData {
  return {
    ...row,
    ...(parentSpanId === null ? {} : { parentSpanId }),
    startTimeMs: startMs,
    endTimeMs: endMs,
    status: error === null ? { code: "ok" } : { code: "error", message: error },
  };
}
