import { afterEach, expect, test } from "bun:test";

import type { Message, Session } from "@june/core";

import { JuneDb } from "./june-db.ts";
import { SqliteMessageRepository, SqliteSessionRepository } from "./sqlite-session-repositories.ts";

const dbs: JuneDb[] = [];
afterEach(() => {
  for (const db of dbs.splice(0)) db.close();
});

const session = (id: string, channel: Session["channel"]): Session => ({
  id,
  userId: "local",
  channel,
  createdAt: "2026-01-01T00:00:00.000Z",
});

const result: Message = {
  id: "m-result",
  sessionId: "origin",
  userId: "local",
  role: "assistant",
  kind: "scheduled_result",
  content: "Your daily summary",
  redactions: [],
  partial: false,
  traceId: "t1",
  createdAt: "2026-01-01T00:00:01.000Z",
};

test("a scheduled result message keeps its kind", async () => {
  const db = JuneDb.open(":memory:");
  dbs.push(db);
  await new SqliteSessionRepository(db).insert(session("origin", "api"));
  const messages = new SqliteMessageRepository(db);

  await messages.insert(result);

  const [stored] = await messages.listBySession("local", "origin");
  expect(stored?.kind).toBe("scheduled_result");
});

test("a session created by the scheduler is stored with its channel", async () => {
  const db = JuneDb.open(":memory:");
  dbs.push(db);
  const sessions = new SqliteSessionRepository(db);

  await sessions.insert(session("run-1", "scheduler"));

  expect((await sessions.findById("local", "run-1"))?.channel).toBe("scheduler");
});
