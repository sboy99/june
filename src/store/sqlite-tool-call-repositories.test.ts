import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { JuneDb } from "./june-db.ts";
import { SqliteSessionRepository } from "./sqlite-session-repositories.ts";
import {
  SqliteApprovalRepository,
  SqliteToolCallRepository,
} from "./sqlite-tool-call-repositories.ts";
import {
  approvalRecord,
  describeToolCallRepositories,
  toolCallRecord,
} from "./tool-call-repositories.contract.ts";

const dirs: string[] = [];
const dbs: JuneDb[] = [];

function openDb(path?: string): JuneDb {
  const dir = mkdtempSync(join(tmpdir(), "june-toolcalls-"));
  dirs.push(dir);
  const db = JuneDb.open(path ?? join(dir, "j.db"));
  dbs.push(db);
  return db;
}

afterEach(() => {
  for (const db of dbs.splice(0)) db.close();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describeToolCallRepositories("sqlite", async () => {
  const db = openDb();
  const sessions = new SqliteSessionRepository(db);
  return {
    toolCalls: new SqliteToolCallRepository(db),
    approvals: new SqliteApprovalRepository(db),
    seedSession: (userId, sessionId) =>
      sessions.insert({
        id: sessionId,
        userId,
        channel: "api",
        createdAt: "2026-01-01T00:00:00.000Z",
      }),
  };
});

test("migration 0003 creates tool_calls and approvals with required user_id and session_id", () => {
  const db = openDb();

  expect(db.columns("tool_calls")).toEqual(
    expect.arrayContaining([
      "id",
      "user_id",
      "session_id",
      "message_id",
      "call_id",
      "tool",
      "args",
      "verdict",
      "ok",
      "output",
      "cost_usd",
      "trace_id",
      "created_at",
    ]),
  );
  expect(db.columns("approvals")).toEqual(
    expect.arrayContaining([
      "id",
      "user_id",
      "session_id",
      "tool_call_id",
      "status",
      "decided_by",
      "decided_at",
      "created_at",
    ]),
  );
});

test("a tool call without a user or session is rejected", async () => {
  const db = openDb();
  const sessions = new SqliteSessionRepository(db);
  await sessions.insert({ id: "s1", userId: "local", channel: "api", createdAt: "now" });
  const repo = new SqliteToolCallRepository(db);

  const noUser = { ...toolCallRecord(), userId: undefined } as unknown as Parameters<
    typeof repo.insert
  >[0];
  const noSession = { ...toolCallRecord(), sessionId: undefined } as unknown as Parameters<
    typeof repo.insert
  >[0];

  await expect(repo.insert(noUser)).rejects.toThrow();
  await expect(repo.insert(noSession)).rejects.toThrow();
});

test("an approval without a user or session is rejected", async () => {
  const db = openDb();
  const sessions = new SqliteSessionRepository(db);
  await sessions.insert({ id: "s1", userId: "local", channel: "api", createdAt: "now" });
  await new SqliteToolCallRepository(db).insert(toolCallRecord());
  const repo = new SqliteApprovalRepository(db);

  const noUser = { ...approvalRecord(), userId: undefined } as unknown as Parameters<
    typeof repo.insert
  >[0];
  const noSession = { ...approvalRecord(), sessionId: undefined } as unknown as Parameters<
    typeof repo.insert
  >[0];

  await expect(repo.insert(noUser)).rejects.toThrow();
  await expect(repo.insert(noSession)).rejects.toThrow();
});

test("the migration applies on an existing june.db that already holds Stage 1 data", async () => {
  const dir = mkdtempSync(join(tmpdir(), "june-existing-"));
  dirs.push(dir);
  const path = join(dir, "june.db");
  const first = JuneDb.open(path);
  await new SqliteSessionRepository(first).insert({
    id: "s1",
    userId: "local",
    channel: "api",
    createdAt: "now",
  });
  // Roll back to Stage 1: forget migration 0003 and every later one, and drop their tables.
  first.exec(
    "DELETE FROM __drizzle_migrations WHERE created_at NOT IN (SELECT created_at FROM __drizzle_migrations ORDER BY created_at LIMIT 3)",
  );
  // The triggers on the table that stays; they read the column.
  for (const trigger of ["warning_stored", "message_stored"])
    first.exec(`DROP TRIGGER live_events_${trigger}`);
  first.exec("ALTER TABLE messages DROP COLUMN kind");
  for (const table of [
    "trace_spans",
    "live_events",
    "session_summaries",
    "idempotency_keys",
    "api_tokens",
    "worker_heartbeat",
    "skill_injections",
    "skills",
    "skill_versions",
    "feedback",
    "affect",
    "reflection_runs",
    "approvals",
    "tool_calls",
    "schedules",
    "runs",
    "memory_fts",
    "memory_ops",
    "kv",
    "memories",
  ])
    first.exec(`DROP TABLE ${table}`);
  first.close();

  const reopened = JuneDb.open(path);
  dbs.push(reopened);

  expect(reopened.columns("tool_calls")).toContain("user_id");
  expect(reopened.rows("sessions")).toHaveLength(1);
});
