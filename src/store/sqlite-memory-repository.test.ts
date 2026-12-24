import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { JuneDb } from "./june-db.ts";
import {
  describeMemoryRepository,
  memoryOpRecord,
  memoryRecord,
  V3,
} from "./memory-repository.contract.ts";
import { SqliteMemoryRepository } from "./sqlite-memory-repository.ts";
import { SqliteSessionRepository } from "./sqlite-session-repositories.ts";

const dirs: string[] = [];
const dbs: JuneDb[] = [];

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "june-memory-"));
  dirs.push(dir);
  return dir;
}

function openDb(path = join(tempDir(), "j.db")): JuneDb {
  const db = JuneDb.open(path);
  dbs.push(db);
  return db;
}

afterEach(() => {
  for (const db of dbs.splice(0)) db.close();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describeMemoryRepository("sqlite", async () => new SqliteMemoryRepository(openDb()));

test("migration 0004 creates memories, memory_fts, memory_ops and kv", () => {
  const db = openDb();

  expect(db.columns("memories")).toEqual([
    "id",
    "user_id",
    "kind",
    "content",
    "importance",
    "confidence",
    "provenance",
    "superseded_by",
    "expires_at",
    "created_at",
    "last_recalled_at",
  ]);
  expect(db.columns("memory_ops")).toEqual([
    "id",
    "user_id",
    "memory_id",
    "op",
    "verdict",
    "reason",
    "source",
    "content_hash",
    "trace_id",
    "created_at",
    "op_key",
  ]);
  expect(db.columns("memory_ops")).not.toContain("content");
  expect(db.columns("kv")).toEqual(["key", "value"]);
  expect(db.columns("memory_fts")).toEqual(["content"]);
});

test("memory_ops rows cannot be updated or deleted", async () => {
  const db = openDb();
  await new SqliteMemoryRepository(db).appendOp(memoryOpRecord());

  expect(() => db.exec("UPDATE memory_ops SET reason = 'x'")).toThrow(/append-only/);
  expect(() => db.exec("DELETE FROM memory_ops")).toThrow(/append-only/);
});

test("a memory or memory op without a user is rejected", async () => {
  const repo = new SqliteMemoryRepository(openDb());

  const noUser = { ...memoryRecord(), userId: undefined } as unknown as Parameters<
    typeof repo.insertWithVectors
  >[0];
  const opNoUser = { ...memoryOpRecord(), userId: undefined } as unknown as Parameters<
    typeof repo.appendOp
  >[0];

  await expect(repo.insertWithVectors(noUser, [])).rejects.toThrow();
  await expect(repo.appendOp(opNoUser)).rejects.toThrow();
});

test("a failed write leaves no row, vector or keyword entry behind", async () => {
  const db = openDb();
  const repo = new SqliteMemoryRepository(db);
  const wrongDim = { version: V3, embedding: new Float32Array([1, 0]) };

  await expect(
    repo.insertWithVectors(memoryRecord(), [
      { version: V3, embedding: new Float32Array([1, 0, 0]) },
      wrongDim,
    ]),
  ).rejects.toThrow();

  expect(db.rows("memories")).toEqual([]);
  expect(db.rows("memory_fts")).toEqual([]);
  expect(db.rows("memory_vec_3")).toEqual([]);
});

test("a hard delete removes the row, its vectors in every dimension and its keyword entry", async () => {
  const db = openDb();
  const repo = new SqliteMemoryRepository(db);
  await repo.insertWithVectors(memoryRecord({ id: "m1" }), [
    { version: V3, embedding: new Float32Array([1, 0, 0]) },
    { version: { model: "wide", dim: 4 }, embedding: new Float32Array([1, 0, 0, 0]) },
  ]);
  await repo.insertWithVectors(memoryRecord({ id: "m2", content: "keep me" }), [
    { version: V3, embedding: new Float32Array([0, 1, 0]) },
  ]);

  await repo.hardDelete("local", "m1");

  expect(db.rows("memories").map((r) => r.id)).toEqual(["m2"]);
  expect(db.rows("memory_fts").map((r) => r.content)).toEqual(["keep me"]);
  expect(db.rows("memory_vec_3").map((r) => r.memory_id)).toEqual(["m2"]);
  expect(db.rows("memory_vec_4")).toEqual([]);
});

test("the migration applies on an existing june.db that already holds Stage 2 data", async () => {
  const path = join(tempDir(), "june.db");
  const first = JuneDb.open(path);
  await new SqliteSessionRepository(first).insert({
    id: "s1",
    userId: "local",
    channel: "api",
    createdAt: "now",
  });
  first.exec(
    "DELETE FROM __drizzle_migrations WHERE created_at IN (SELECT created_at FROM __drizzle_migrations ORDER BY created_at DESC LIMIT 18)",
  );
  // Triggers on the tables that stay: the migration creates them again.
  const triggers = ["approval_opened", "approval_answered", "warning_stored"];
  for (const trigger of [...triggers, "message_stored", "tool_result_stored"])
    first.exec(`DROP TRIGGER live_events_${trigger}`);
  first.exec("ALTER TABLE messages DROP COLUMN kind");
  first.exec("ALTER TABLE tool_calls DROP COLUMN parent_tool_call_id");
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
    "schedules",
    "runs",
    "memory_fts",
    "memory_ops",
    "kv",
    "memories",
  ])
    first.exec(`DROP TABLE ${table}`);
  first.close();

  const reopened = openDb(path);

  expect(reopened.columns("memories")).toContain("user_id");
  expect(reopened.rows("sessions")).toHaveLength(1);
});

test("memories and the active version survive a reopen", async () => {
  const path = join(tempDir(), "june.db");
  const first = JuneDb.open(path);
  const repo = new SqliteMemoryRepository(first);
  await repo.insertWithVectors(memoryRecord(), [
    { version: V3, embedding: new Float32Array([1, 0, 0]) },
  ]);
  await repo.setActiveVersion(V3);
  first.close();

  const reopened = new SqliteMemoryRepository(openDb(path));

  expect(await reopened.getActiveVersion()).toEqual(V3);
  expect(
    await reopened.vectorSearch(
      "local",
      new Float32Array([1, 0, 0]),
      V3,
      5,
      "2026-06-01T00:00:00.000Z",
    ),
  ).toEqual([memoryRecord()]);
});
