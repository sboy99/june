import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { AuditEntry, IAuditLog } from "@june/core";

import { JuneDb } from "./june-db.ts";
import { SqliteAuditLog } from "./sqlite-audit-log.ts";

const dirs: string[] = [];
const dbs: JuneDb[] = [];

function openTempDb(): JuneDb {
  const dir = mkdtempSync(join(tmpdir(), "june-db-"));
  dirs.push(dir);
  const db = JuneDb.open(join(dir, "june.db"));
  dbs.push(db);
  return db;
}

afterEach(() => {
  for (const db of dbs.splice(0)) db.close();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const entry: AuditEntry = {
  envelope: { userId: "local", sessionId: "s1", traceId: "t1", principal: "user" },
  action: "echo",
  payloadHash: "abc123",
  occurredAt: "2026-01-01T00:00:00.000Z",
};

test("opens in WAL mode with sqlite-vec loaded", () => {
  const db = openTempDb();

  expect(db.pragma("journal_mode")).toBe("wal");
  expect(db.pragma("foreign_keys")).toBe(1);
  expect(db.vecVersion()).toMatch(/^v\d/);
});

test("migrations create jobs, locks and audit_log with their columns", () => {
  const db = openTempDb();

  expect(db.columns("jobs")).toEqual(
    expect.arrayContaining([
      "id",
      "kind",
      "payload",
      "status",
      "attempts",
      "max_attempts",
      "run_at",
      "lease_until",
      "last_error",
      "created_at",
      "updated_at",
    ]),
  );
  expect(db.columns("locks")).toEqual(["name", "owner", "lease_until"]);
  expect(db.columns("audit_log")).toEqual([
    "id",
    "user_id",
    "session_id",
    "trace_id",
    "principal",
    "action",
    "payload_hash",
    "occurred_at",
  ]);
});

test("opening an already migrated db again is a no-op", () => {
  const dir = mkdtempSync(join(tmpdir(), "june-db-"));
  dirs.push(dir);
  const path = join(dir, "june.db");
  JuneDb.open(path).close();

  const again = JuneDb.open(path);
  dbs.push(again);

  expect(again.columns("jobs").length).toBeGreaterThan(0);
});

test("SqliteAuditLog stores the payload hash and envelope ids", async () => {
  const db = openTempDb();
  const log: IAuditLog = new SqliteAuditLog(db);

  await log.append(entry);

  expect(db.rows("audit_log")).toEqual([
    {
      id: 1,
      user_id: "local",
      session_id: "s1",
      trace_id: "t1",
      principal: "user",
      action: "echo",
      payload_hash: "abc123",
      occurred_at: "2026-01-01T00:00:00.000Z",
    },
  ]);
});

test("audit_log rejects updates and deletes", async () => {
  const db = openTempDb();
  await new SqliteAuditLog(db).append(entry);

  expect(() => db.exec("UPDATE audit_log SET action = 'x'")).toThrow(/append.only/i);
  expect(() => db.exec("DELETE FROM audit_log")).toThrow(/append.only/i);
  expect(db.rows("audit_log")).toHaveLength(1);
});

test("checkpoint folds the WAL into the main file and leaves the WAL empty", () => {
  const db = openTempDb();
  db.exec("CREATE TABLE t (x TEXT)");
  for (let i = 0; i < 50; i += 1) db.run("INSERT INTO t (x) VALUES (?)", `row-${i}`);
  const walPath = join(dirs[dirs.length - 1]!, "june.db-wal");
  expect(statSync(walPath).size).toBeGreaterThan(0);

  db.checkpoint();

  expect(statSync(walPath).size).toBe(0);
});

test("ping succeeds while open and throws once closed", () => {
  const db = openTempDb();
  expect(() => db.ping()).not.toThrow();
  db.close();
  expect(() => db.ping()).toThrow();
});

test("a transaction takes the write lock before it reads, so another process waits instead of breaking it", () => {
  const dir = mkdtempSync(join(tmpdir(), "june-db-"));
  dirs.push(dir);
  const path = join(dir, "june.db");
  const [api, worker] = [JuneDb.open(path), JuneDb.open(path)];
  dbs.push(api, worker);
  api.exec("CREATE TABLE t(x)");
  // The other connection gives up at once, so the test does not sit out the busy timeout.
  worker.exec("PRAGMA busy_timeout = 0");

  api.transaction(() => {
    api.all("SELECT x FROM t");
    expect(() => worker.run("INSERT INTO t VALUES (1)")).toThrow("database is locked");
    api.run("INSERT INTO t VALUES (2)");
  });

  expect(api.all<{ x: number }>("SELECT x FROM t")).toEqual([{ x: 2 }]);
});
