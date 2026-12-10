import { afterEach, expect, test } from "bun:test";

import type { Message } from "@june/core";

import { JuneDb } from "./june-db.ts";
import { SqliteMessageRepository, SqliteSessionRepository } from "./sqlite-session-repositories.ts";

const dbs: JuneDb[] = [];
afterEach(() => {
  for (const db of dbs.splice(0)) db.close();
});

const message = (overrides: Partial<Message>): Message => ({
  id: "m1",
  sessionId: "s1",
  userId: "local",
  role: "user",
  kind: "chat",
  content: "hi",
  redactions: [],
  partial: false,
  traceId: "t",
  createdAt: "2026-01-01T00:00:00.000Z",
  ...overrides,
});

async function seed() {
  const db = JuneDb.open(":memory:");
  dbs.push(db);
  const sessions = new SqliteSessionRepository(db);
  for (const userId of ["local", "other"]) {
    await sessions.insert({
      id: `s-${userId}`,
      userId,
      channel: "api",
      createdAt: "2026-01-01T00:00:00.000Z",
    });
  }
  const repo = new SqliteMessageRepository(db);
  const rows: [string, string, Partial<Message>][] = [
    ["a", "local", { createdAt: "2026-01-01T00:00:01.000Z" }],
    ["b", "local", { role: "assistant", createdAt: "2026-01-01T00:00:02.000Z" }],
    [
      "c",
      "local",
      { kind: "scheduled_result", role: "assistant", createdAt: "2026-01-01T00:00:03.000Z" },
    ],
    ["d", "local", { createdAt: "2026-01-01T00:00:04.000Z" }],
    ["x", "other", { createdAt: "2026-01-01T00:00:02.500Z" }],
  ];
  for (const [id, userId, o] of rows)
    await repo.insert(message({ id, userId, sessionId: `s-${userId}`, ...o }));
  return repo;
}

test("lists a user's chat messages after a time, oldest first, never another user's or a scheduled result", async () => {
  const repo = await seed();

  const all = await repo.listChatSince("local", null, 10);
  const later = await repo.listChatSince("local", "2026-01-01T00:00:02.000Z", 10);
  const capped = await repo.listChatSince("local", null, 1);

  expect(all.map((m) => m.id)).toEqual(["a", "b", "d"]);
  expect(later.map((m) => m.id)).toEqual(["d"]);
  expect(capped.map((m) => m.id)).toEqual(["a"]);
});

test("lists the users that have chat messages", async () => {
  const repo = await seed();

  expect([...(await repo.listUserIds())].sort()).toEqual(["local", "other"]);
});
