import { afterEach, expect, test } from "bun:test";

import type { SessionSummary } from "@june/core";

import { JuneDb } from "./june-db.ts";
import { SqliteSessionRepository } from "./sqlite-session-repositories.ts";
import { SqliteSessionSummaryRepository } from "./sqlite-session-summary-repository.ts";

const dbs: JuneDb[] = [];
afterEach(() => {
  for (const db of dbs.splice(0)) db.close();
});

async function open(): Promise<SqliteSessionSummaryRepository> {
  const db = JuneDb.open(":memory:");
  dbs.push(db);
  await new SqliteSessionRepository(db).insert({
    id: "s1",
    userId: "u1",
    channel: "api",
    createdAt: "2026-01-01T00:00:00.000Z",
  });
  return new SqliteSessionSummaryRepository(db);
}

const summary = (throughTurnId: string, content: string): SessionSummary => ({
  userId: "u1",
  sessionId: "s1",
  throughTurnId,
  content,
  updatedAt: "2026-01-02T00:00:00.000Z",
});

test("a Session has no summary until one is saved", async () => {
  const repo = await open();

  expect(await repo.find("u1", "s1")).toBeNull();
});

test("saving again replaces the Session's one summary", async () => {
  const repo = await open();

  await repo.save(summary("t1", "first"));
  await repo.save(summary("t3", "second"));

  expect(await repo.find("u1", "s1")).toEqual(summary("t3", "second"));
});

test("another user cannot read the summary", async () => {
  const repo = await open();
  await repo.save(summary("t1", "first"));

  expect(await repo.find("u2", "s1")).toBeNull();
});
