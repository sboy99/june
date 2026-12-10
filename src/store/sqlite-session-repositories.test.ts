import { Database } from "bun:sqlite";
import { afterEach, expect, test } from "bun:test";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { Message, NewJob, Session } from "@june/core";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { migrate } from "drizzle-orm/bun-sqlite/migrator";

import { JuneDb } from "./june-db.ts";
import {
  SqliteMessageRepository,
  SqliteSessionRepository,
  SqliteUserRepository,
} from "./sqlite-session-repositories.ts";

const dirs: string[] = [];
const dbs: JuneDb[] = [];

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "june-sessions-"));
  dirs.push(dir);
  return dir;
}

function openDb(path: string): JuneDb {
  const db = JuneDb.open(path);
  dbs.push(db);
  return db;
}

afterEach(() => {
  for (const db of dbs.splice(0)) db.close();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const session: Session = {
  id: "s1",
  userId: "local",
  channel: "api",
  createdAt: "2026-01-01T00:00:00.000Z",
};

const message = (overrides: Partial<Message> = {}): Message => ({
  id: "m1",
  sessionId: "s1",
  userId: "local",
  role: "user",
  kind: "chat",
  content: "hello",
  redactions: [{ kind: "email", count: 1 }],
  partial: false,
  traceId: "t1",
  createdAt: "2026-01-01T00:00:01.000Z",
  ...overrides,
});

test("a stored session is found for its owner", async () => {
  const sessions = new SqliteSessionRepository(openDb(join(tempDir(), "j.db")));

  await sessions.insert(session);

  expect(await sessions.findById("local", "s1")).toEqual(session);
});

test("another user's session lookup returns null, same as an unknown id", async () => {
  const sessions = new SqliteSessionRepository(openDb(join(tempDir(), "j.db")));
  await sessions.insert(session);

  expect(await sessions.findById("mallory", "s1")).toBeNull();
  expect(await sessions.findById("local", "nope")).toBeNull();
});

test("messages come back in creation order with redactions and partial intact", async () => {
  const db = openDb(join(tempDir(), "j.db"));
  await new SqliteSessionRepository(db).insert(session);
  const messages = new SqliteMessageRepository(db);

  await messages.insert(
    message({
      id: "m2",
      createdAt: "2026-01-01T00:00:02.000Z",
      role: "assistant",
      partial: true,
      redactions: [],
    }),
  );
  await messages.insert(message());

  const listed = await messages.listBySession("local", "s1");
  expect(listed.map((m) => m.id)).toEqual(["m1", "m2"]);
  expect(listed[0]!.redactions).toEqual([{ kind: "email", count: 1 }]);
  expect(listed[1]!.partial).toBe(true);
});

test("listing messages is scoped to the owning user", async () => {
  const db = openDb(join(tempDir(), "j.db"));
  await new SqliteSessionRepository(db).insert(session);
  const messages = new SqliteMessageRepository(db);
  await messages.insert(message());

  expect(await messages.listBySession("mallory", "s1")).toEqual([]);
});

test("sessions and messages survive reopening the database", async () => {
  const path = join(tempDir(), "j.db");
  const first = openDb(path);
  await new SqliteSessionRepository(first).insert(session);
  await new SqliteMessageRepository(first).insert(message());
  first.close();

  const second = openDb(path);

  expect(await new SqliteSessionRepository(second).findById("local", "s1")).toEqual(session);
  expect(await new SqliteMessageRepository(second).listBySession("local", "s1")).toHaveLength(1);
});

test("upserting the same user twice keeps one row", async () => {
  const db = openDb(join(tempDir(), "j.db"));
  const users = new SqliteUserRepository(db);

  await users.upsert("local", "2026-01-01T00:00:00.000Z");
  await users.upsert("local", "2026-02-02T00:00:00.000Z");

  expect(db.rows("users")).toEqual([{ id: "local", created_at: "2026-01-01T00:00:00.000Z" }]);
});

test("a message without user or session id is rejected by the schema", () => {
  const db = openDb(join(tempDir(), "j.db"));

  expect(() =>
    db.exec(
      "INSERT INTO messages (id, role, content, redactions, partial, trace_id, created_at) VALUES ('x','user','c','[]',0,'t','now')",
    ),
  ).toThrow();
  expect(db.columns("sessions")).toEqual(["id", "user_id", "channel", "created_at"]);
});

test("migration 0002 applies cleanly on an existing Stage 0 database", () => {
  const dir = tempDir();
  const stage0Migrations = join(dir, "migrations");
  cpSync(join(import.meta.dir, "migrations"), stage0Migrations, { recursive: true });
  const journalPath = join(stage0Migrations, "meta", "_journal.json");
  const journal = JSON.parse(readFileSync(journalPath, "utf8")) as { entries: { idx: number }[] };
  writeFileSync(
    journalPath,
    JSON.stringify({ ...journal, entries: journal.entries.filter((e) => e.idx < 2) }),
  );
  const path = join(dir, "j.db");
  const old = new Database(path, { create: true });
  migrate(drizzle(old), { migrationsFolder: stage0Migrations });
  old.run(
    "INSERT INTO audit_log (user_id, session_id, trace_id, principal, action, payload_hash, occurred_at) VALUES ('local','s','t','user','echo','h','now')",
  );
  old.close();

  const db = openDb(path);

  expect(db.rows("audit_log")).toHaveLength(1);
  expect(db.columns("users")).toEqual(["id", "created_at"]);
  expect(db.columns("messages")).toContain("session_id");
});

const extractJob = (overrides: Partial<NewJob> = {}): NewJob => ({
  id: "memory.extract:m1",
  kind: "memory.extract",
  payload: "{}",
  maxAttempts: 3,
  runAt: 5,
  now: 5,
  ...overrides,
});

async function seededRepos(db: JuneDb) {
  await new SqliteUserRepository(db).upsert("local", "2026-01-01T00:00:00.000Z");
  await new SqliteSessionRepository(db).insert(session);
  return new SqliteMessageRepository(db);
}

test("a message stored with a job commits both", async () => {
  const db = openDb(join(tempDir(), "j.db"));
  const messages = await seededRepos(db);

  await messages.insert(message({ role: "assistant" }), extractJob());

  expect(db.rows("messages")).toHaveLength(1);
  expect(db.rows("jobs")).toHaveLength(1);
});

test("a message stored with several jobs commits all of them", async () => {
  const db = openDb(join(tempDir(), "j.db"));
  const messages = await seededRepos(db);

  await messages.insert(message({ role: "assistant" }), [
    extractJob(),
    extractJob({ id: "feedback.classify:m1", kind: "feedback.classify" }),
  ]);

  expect(db.rows("jobs")).toHaveLength(2);
});

test("storing the same job id twice keeps one job and does not fail", async () => {
  const db = openDb(join(tempDir(), "j.db"));
  const messages = await seededRepos(db);
  await messages.insert(message({ id: "a1", role: "assistant" }), extractJob());

  await messages.insert(message({ id: "a2", role: "assistant" }), extractJob());

  expect(db.rows("messages")).toHaveLength(2);
  expect(db.rows("jobs")).toHaveLength(1);
});

test("when the job insert fails the message is not stored either", async () => {
  const db = openDb(join(tempDir(), "j.db"));
  const messages = await seededRepos(db);

  await expect(
    messages.insert(
      message({ role: "assistant" }),
      extractJob({ kind: null as unknown as string }),
    ),
  ).rejects.toThrow();

  expect(db.rows("messages")).toHaveLength(0);
  expect(db.rows("jobs")).toHaveLength(0);
});
