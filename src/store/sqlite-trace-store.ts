import type { ISpanExporter, ITraceReader, SpanData, StoredTrace, TracedTurn } from "@june/core";
import { and, asc, desc, eq, exists, inArray, lt, sql } from "drizzle-orm";

import type { JuneDb } from "./june-db.ts";
import { auditLog, messages, toolCalls, traceSpans } from "./schema.ts";
import { blockedByGate1 } from "./trace-ownership.ts";

interface TurnFilter {
  readonly sessionId?: string;
  readonly limit: number;
}

/** How long a Turn can be opened in the trace view. Spans no user owns go the same way. */
export const TRACE_RETENTION_MS = 30 * 24 * 60 * 60_000;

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

  public async listTurns(userId: string, filter: TurnFilter): Promise<readonly TracedTurn[]> {
    return [...this.messageTurns(userId, filter), ...this.blockedTurns(userId, filter)]
      .toSorted((a, b) => b.startedAt.localeCompare(a.startedAt))
      .slice(0, filter.limit);
  }

  public async getTrace(userId: string, traceId: string): Promise<StoredTrace | null> {
    const turn = this.db.orm
      .select({ role: messages.role, content: messages.content })
      .from(messages)
      .where(and(eq(messages.userId, userId), eq(messages.traceId, traceId)))
      .orderBy(asc(messages.createdAt), asc(messages.id))
      .all();
    if (turn.length === 0 && !this.isBlocked(userId, traceId)) return null;
    const rows = this.db.orm
      .select()
      .from(traceSpans)
      .where(eq(traceSpans.traceId, traceId))
      .orderBy(asc(traceSpans.startMs))
      .all();
    if (rows.length === 0) return null;
    const calls = this.db.orm
      .select({
        recordId: toolCalls.id,
        toolName: toolCalls.tool,
        args: toolCalls.args,
        output: toolCalls.output,
      })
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

  /**
   * The traces the user's messages carry, newest first. A scheduled Run's user message is in the
   * Run's own Session while its result or alert is in the thread, so a trace is in every Session
   * that has one of its messages.
   */
  private messageTurns(userId: string, { sessionId, limit }: TurnFilter): TracedTurn[] {
    const traced = this.db.orm
      .select({ one: sql`1` })
      .from(traceSpans)
      .where(eq(traceSpans.traceId, messages.traceId));
    const inSession =
      sessionId === undefined
        ? undefined
        : inArray(
            messages.traceId,
            this.db.orm
              .select({ traceId: messages.traceId })
              .from(messages)
              .where(and(eq(messages.userId, userId), eq(messages.sessionId, sessionId))),
          );
    const startedAt = sql<string>`min(${messages.createdAt})`;
    const newest = this.db.orm
      .select({ traceId: messages.traceId, startedAt })
      .from(messages)
      .where(and(eq(messages.userId, userId), inSession, exists(traced)))
      .groupBy(messages.traceId)
      .orderBy(desc(startedAt), desc(sql`max(${messages.id})`))
      .limit(limit)
      .all();
    const rows = this.db.orm
      .select({
        traceId: messages.traceId,
        sessionId: messages.sessionId,
        role: messages.role,
        content: messages.content,
      })
      .from(messages)
      .where(
        and(
          eq(messages.userId, userId),
          inArray(
            messages.traceId,
            newest.map((turn) => turn.traceId),
          ),
        ),
      )
      .orderBy(asc(messages.createdAt), asc(messages.id))
      .all();
    const byTrace = Map.groupBy(rows, (row) => row.traceId);
    return newest.map(({ traceId, startedAt: at }) => {
      const own = byTrace.get(traceId) ?? [];
      const asked = own.find((row) => row.role === "user");
      const first = asked ?? own[0]!;
      return {
        traceId,
        sessionId: sessionId ?? first.sessionId,
        prompt: first.content,
        startedAt: at,
      };
    });
  }

  private blockedTurns(userId: string, { sessionId, limit }: TurnFilter): TracedTurn[] {
    return this.db.orm
      .select({
        traceId: auditLog.traceId,
        sessionId: auditLog.sessionId,
        startedAt: auditLog.occurredAt,
      })
      .from(auditLog)
      .where(
        and(
          blockedByGate1(this.db, userId),
          sessionId === undefined ? undefined : eq(auditLog.sessionId, sessionId),
          // A blocked scheduled Run is already listed by the alert it left in the thread.
          sql`${auditLog.traceId} NOT IN (${this.db.orm
            .select({ traceId: messages.traceId })
            .from(messages)
            .where(eq(messages.userId, userId))})`,
        ),
      )
      .orderBy(desc(auditLog.occurredAt), desc(auditLog.id))
      .limit(limit)
      .all()
      .map((turn) => ({ ...turn, prompt: null }));
  }

  private isBlocked(userId: string, traceId: string): boolean {
    const row = this.db.orm
      .select({ id: auditLog.id })
      .from(auditLog)
      .where(and(blockedByGate1(this.db, userId), eq(auditLog.traceId, traceId)))
      .limit(1)
      .get();
    return row !== undefined;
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
