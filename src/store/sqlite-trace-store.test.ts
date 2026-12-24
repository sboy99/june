import { afterEach, beforeEach, expect, test } from "bun:test";

import type { SpanData } from "@june/core";

import { JuneDb } from "./june-db.ts";
import { SqliteAuditLog } from "./sqlite-audit-log.ts";
import { SqliteMessageRepository, SqliteSessionRepository } from "./sqlite-session-repositories.ts";
import { SqliteTraceStore } from "./sqlite-trace-store.ts";
import { traceDataSource } from "./sqlite-user-data-sources.ts";

let db: JuneDb;
let store: SqliteTraceStore;
beforeEach(() => {
  db = JuneDb.open(":memory:");
  store = new SqliteTraceStore(db);
});
afterEach(() => db.close());

const span = (spanId: string, traceId: string, endTimeMs = 2000): SpanData => ({
  name: "turn",
  traceId,
  spanId,
  startTimeMs: 1000,
  endTimeMs,
  attributes: { "job.attempt": 1 },
  status: { code: "ok" },
});

async function addTurn(userId: string, traceId: string): Promise<void> {
  const sessionId = `session-${userId}`;
  const createdAt = "2030-01-01T08:00:00.000Z";
  const sessions = new SqliteSessionRepository(db);
  await sessions.insert({ id: sessionId, userId, channel: "api", createdAt });
  await new SqliteMessageRepository(db).insert({
    id: `message-${userId}`,
    sessionId,
    userId,
    role: "user",
    kind: "chat",
    content: "hi",
    redactions: [],
    partial: false,
    traceId,
    createdAt,
  });
}

test("a stored span reads back as it was written", async () => {
  await addTurn("me", "mine");
  const failed: SpanData = {
    ...span("a", "mine"),
    parentSpanId: "root",
    status: { code: "error", message: "Boom" },
  };

  store.export(failed);

  expect((await store.getTrace("me", "mine"))?.spans).toEqual([failed]);
});

test("a user's export and delete cover the spans of their Turns only", async () => {
  await addTurn("me", "mine");
  await addTurn("other", "theirs");
  store.export(span("a", "mine"));
  store.export(span("b", "theirs"));
  const source = traceDataSource(db);

  expect(await source.export("me")).toMatchObject({ trace_spans: [{ spanId: "a" }] });
  expect(await source.delete("me")).toBe(1);

  expect(await store.getTrace("me", "mine")).toBeNull();
  expect((await store.getTrace("other", "theirs"))?.spans).toHaveLength(1);
});

test("pruning removes only the spans that ended before the cut", async () => {
  await addTurn("me", "mine");
  store.export(span("old", "mine", 1000));
  store.export(span("new", "mine", 5000));

  expect(await store.prune(5000)).toBe(1);

  expect((await store.getTrace("me", "mine"))?.spans.map((s) => s.spanId)).toEqual(["new"]);
});

test("a user's delete covers the spans of an input Gate 1 blocked", async () => {
  await new SqliteAuditLog(db).append({
    envelope: { userId: "me", sessionId: "s", traceId: "blocked", principal: "user" },
    action: "gate.denied",
    payloadHash: "hash",
    occurredAt: "2030-01-01T08:00:00.000Z",
  });
  store.export({ ...span("g", "blocked"), name: "gate1", attributes: { "gate1.verdict": "deny" } });

  expect(await store.getTrace("other", "blocked")).toBeNull();
  expect(await traceDataSource(db).delete("me")).toBe(1);
  expect(await store.getTrace("me", "blocked")).toBeNull();
});
