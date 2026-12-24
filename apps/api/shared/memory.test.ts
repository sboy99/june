import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { fakeClock, fakeIds } from "@june/core";
import type {
  AuditEntry,
  EmbeddingVersion,
  Envelope,
  IAuditLog,
  IEmbedder,
  IEventBus,
  IMemoryRepository,
  JuneEvent,
  MemoryOp,
  NewMemory,
  Provenance,
} from "@june/core";
import { FakeEmbedder } from "@june/gateway";
import { MemoryNotFound } from "@june/memory";
import {
  InMemoryMemoryRepository,
  JuneDb,
  SqliteAuditLog,
  SqliteMemoryRepository,
} from "@june/store";

import { createMemoryWrite } from "./memory.ts";

const NOW_MS = Date.parse("2026-06-01T00:00:00.000Z");
const NOW = new Date(NOW_MS).toISOString();
const WANTED: EmbeddingVersion = { model: "fake", dim: 8 };
const OLD: EmbeddingVersion = { model: "fake-old", dim: 8 };
const me: Envelope = { userId: "u1", sessionId: "s1", traceId: "t1", principal: "user" };
const other: Envelope = { userId: "u2", sessionId: "s2", traceId: "t2", principal: "user" };
const fromTurn: Provenance = { source: "extraction", turnId: "turn1", traceId: "t1" };

interface SetupOptions {
  readonly repo?: IMemoryRepository;
  readonly embedder?: IEmbedder;
  readonly audit?: IAuditLog;
}

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function setup(options: SetupOptions = {}) {
  const repo = options.repo ?? new InMemoryMemoryRepository();
  const audits: AuditEntry[] = [];
  const events: JuneEvent[] = [];
  const bus: IEventBus = { publish: async (e) => void events.push(e), subscribe: () => () => {} };
  let next = 0;
  const { writer, admin } = createMemoryWrite({
    repo,
    embedder: options.embedder ?? new FakeEmbedder(),
    wantedVersion: WANTED,
    audit: {
      append: async (entry) => {
        audits.push(entry);
        await options.audit?.append(entry);
      },
    },
    events: bus,
    config: { episodicTtlDays: 180, maxChars: 200 },
    clock: fakeClock(NOW_MS),
    ids: fakeIds(() => `m${++next}`),
  });
  return { repo, writer, admin, audits, events };
}

const memory = (content: string, overrides: Partial<NewMemory> = {}): NewMemory => ({
  kind: "semantic",
  content,
  importance: 0.5,
  confidence: 0.9,
  provenance: fromTurn,
  ...overrides,
});
const add = (content: string, overrides?: Partial<NewMemory>): MemoryOp => ({
  op: "add",
  memory: memory(content, overrides),
});
const supersede = (targetId: string, content: string): MemoryOp => ({
  op: "supersede",
  targetId,
  memory: memory(content),
});
const forget = (targetId: string): MemoryOp => ({ op: "forget", targetId, provenance: fromTurn });
const ops = async (repo: IMemoryRepository, envelope = me) =>
  repo.listOpsByTrace(envelope.userId, envelope.traceId);

test("an add is stored, embedded with the wanted version, and recorded once", async () => {
  const { repo, writer, audits, events } = setup();

  const [result] = await writer.apply([add("likes green tea")], me);

  expect(result).toMatchObject({
    status: "written",
    memory: { id: "m1", userId: "u1", content: "likes green tea", createdAt: NOW },
  });
  expect((await repo.listLive("u1", NOW)).map((m) => m.id)).toEqual(["m1"]);
  const [vector] = await new FakeEmbedder().embed(["likes green tea"], WANTED);
  expect((await repo.vectorSearch("u1", vector!, WANTED, 5, NOW)).map((m) => m.id)).toEqual(["m1"]);
  expect(await ops(repo)).toMatchObject([
    { memoryId: "m1", op: "add", verdict: "written", source: "extraction", traceId: "t1" },
  ]);
  expect(audits.map((a) => a.action)).toEqual(["memory.written"]);
  expect(events).toMatchObject([{ type: "memory.written", payload: { memoryId: "m1" } }]);
});

test.each([
  ["no trace id", { source: "user" as const, turnId: null, traceId: "" }],
  [
    "an extraction without a Turn id",
    { source: "extraction" as const, turnId: null, traceId: "t1" },
  ],
])("a write with %s is denied and recorded", async (_, provenance) => {
  const { repo, writer, audits, events } = setup();

  const [result] = await writer.apply([add("likes green tea", { provenance })], me);

  expect(result).toMatchObject({ status: "denied" });
  expect(await repo.listLive("u1", NOW)).toEqual([]);
  expect(await ops(repo)).toMatchObject([{ memoryId: null, verdict: "denied" }]);
  expect(audits.map((a) => a.action)).toEqual(["memory.denied"]);
  expect(events).toEqual([]);
});

test("secrets and PII are redacted before storage; content empty after redaction is denied", async () => {
  const { repo, writer } = setup();

  const results = await writer.apply(
    [add("lives at a@b.co, card 4111 1111 1111 1111"), add("a@b.co")],
    me,
  );

  expect(results.map((r) => r.status)).toEqual(["written", "denied"]);
  const [stored] = await repo.listLive("u1", NOW);
  expect(stored!.content).not.toContain("a@b.co");
  expect(stored!.content).not.toContain("4111");
  expect(stored!.content).toContain("[REDACTED:email]");
});

test("an Episodic memory gets the episodic TTL", async () => {
  const { writer } = setup();
  const [result] = await writer.apply([add("talked about tea", { kind: "episodic" })], me);
  expect(result).toMatchObject({ memory: { expiresAt: "2026-11-28T00:00:00.000Z" } });
});

test("supersede writes a new row and links the old one, which is no longer live", async () => {
  const { repo, writer, events } = setup();
  await writer.apply([add("likes green tea")], me);

  const [result] = await writer.apply([supersede("m1", "likes black tea")], me);

  expect(result).toMatchObject({
    status: "written",
    memory: { id: "m3", content: "likes black tea" },
  });
  expect((await repo.findById("u1", "m1"))?.supersededBy).toBe("m3");
  expect((await repo.listLive("u1", NOW)).map((m) => m.id)).toEqual(["m3"]);
  expect(events.map((e) => e.payload)).toEqual([{ memoryId: "m1" }, { memoryId: "m3" }]);
});

test("forget hard-deletes the Memory and records only its id and hash", async () => {
  const { repo, writer, audits, events } = setup();
  await writer.apply([add("likes green tea")], me);

  const [result] = await writer.apply([forget("m1")], me);

  expect(result).toEqual({ status: "forgotten", memoryId: "m1" });
  expect(await repo.findById("u1", "m1")).toBeNull();
  const [, forgotten] = await ops(repo);
  expect(forgotten).toMatchObject({
    memoryId: "m1",
    op: "forget",
    verdict: "forgotten",
    contentHash: expect.any(String),
  });
  expect(JSON.stringify([await ops(repo), audits])).not.toContain("green tea");
  expect(audits.map((a) => a.action)).toEqual(["memory.written", "memory.forgotten"]);
  expect(events.at(-1)).toMatchObject({ type: "memory.forgotten", payload: { memoryId: "m1" } });
});

test("supersede and forget of another user's Memory fail and leave it alone", async () => {
  const { repo, writer } = setup();
  await writer.apply([add("likes green tea")], other);

  const results = await writer.apply([supersede("m1", "likes black tea"), forget("m1")], me);

  expect(results).toMatchObject([{ status: "denied" }, { status: "denied" }]);
  expect(await repo.listLive("u1", NOW)).toEqual([]);
  expect(await repo.findById("u2", "m1")).toMatchObject({ supersededBy: null });
  expect((await ops(repo)).map((o) => [o.memoryId, o.verdict])).toEqual([
    ["m1", "denied"],
    ["m1", "denied"],
  ]);
});

test("a superseded Memory cannot be superseded again", async () => {
  const { writer } = setup();
  await writer.apply([add("likes green tea"), supersede("m1", "likes black tea")], me);
  expect(await writer.apply([supersede("m1", "likes oolong")], me)).toMatchObject([
    { status: "denied" },
  ]);
});

test("one denied op does not stop the others, and results keep the op order", async () => {
  const { repo, writer, audits } = setup();

  const results = await writer.apply(
    [add("likes tea"), forget("missing"), add("   "), add("plays chess")],
    me,
  );

  expect(results.map((r) => r.status)).toEqual(["written", "denied", "denied", "written"]);
  expect((await repo.listLive("u1", NOW)).map((m) => m.content).sort()).toEqual([
    "likes tea",
    "plays chess",
  ]);
  expect(await ops(repo)).toHaveLength(4);
  expect(audits).toHaveLength(4);
});

test("during a re-index a write embeds with the active and the wanted version", async () => {
  const repo = new InMemoryMemoryRepository();
  await repo.setActiveVersion(OLD);
  const { writer } = setup({ repo });

  await writer.apply([add("likes green tea")], me);

  const embedder = new FakeEmbedder();
  for (const version of [OLD, WANTED]) {
    const [vector] = await embedder.embed(["likes green tea"], version);
    expect((await repo.vectorSearch("u1", vector!, version, 5, NOW)).map((m) => m.id)).toEqual([
      "m1",
    ]);
  }
});

test("an embedder failure still writes the Memory, without a vector", async () => {
  const failing: IEmbedder = { embed: async () => Promise.reject(new Error("down")) };
  const { repo, writer } = setup({ embedder: failing });

  await writer.apply([add("likes tea")], me);

  expect((await repo.listLive("u1", NOW)).map((m) => m.content)).toEqual(["likes tea"]);
  expect((await repo.listMissingVectors(OLD, 10)).map((m) => m.content)).toEqual(["likes tea"]);
});

test("admin lists the user's live Memories, optionally by kind", async () => {
  const { writer, admin } = setup();
  await writer.apply(
    [
      add("likes tea"),
      add("talked about tea", { kind: "episodic" }),
      supersede("m1", "likes coffee"),
    ],
    me,
  );
  await writer.apply([add("someone else")], other);

  expect((await admin.list(me)).map((m) => m.content).sort()).toEqual([
    "likes coffee",
    "talked about tea",
  ]);
  expect((await admin.list(me, "episodic")).map((m) => m.content)).toEqual(["talked about tea"]);
});

test("admin forget hard-deletes with source user", async () => {
  const { repo, writer, admin, events } = setup();
  await writer.apply([add("likes tea")], me);

  await admin.forget("m1", me);

  expect(await repo.findById("u1", "m1")).toBeNull();
  expect((await ops(repo)).at(-1)).toMatchObject({
    op: "forget",
    verdict: "forgotten",
    source: "user",
  });
  expect(events.at(-1)).toMatchObject({ type: "memory.forgotten" });
});

test("admin forget of an unknown or another user's Memory throws MemoryNotFound", async () => {
  const { writer, admin } = setup();
  await writer.apply([add("likes tea")], other);

  await expect(admin.forget("m1", me)).rejects.toBeInstanceOf(MemoryNotFound);
  await expect(admin.forget("nope", me)).rejects.toBeInstanceOf(MemoryNotFound);
});

test("in SQLite, Forget leaves the Memory in no memory table and its content in no record", async () => {
  const dir = mkdtempSync(join(tmpdir(), "june-memory-write-"));
  dirs.push(dir);
  const db = JuneDb.open(join(dir, "j.db"));
  try {
    const { writer } = setup({
      repo: new SqliteMemoryRepository(db),
      audit: new SqliteAuditLog(db),
    });
    await writer.apply([add("likes green tea"), add("plays chess")], me);

    await writer.apply([forget("m1")], me);

    const count = (sql: string) => db.all<{ n: number }>(sql, "m1")[0]?.n;
    expect(count("SELECT count(*) AS n FROM memories WHERE id = ?")).toBe(0);
    expect(count("SELECT count(*) AS n FROM memory_vec_8 WHERE memory_id = ?")).toBe(0);
    expect(db.all("SELECT rowid FROM memory_fts WHERE memory_fts MATCH 'green'")).toEqual([]);
    const records = JSON.stringify([
      db.all("SELECT * FROM memory_ops"),
      db.all("SELECT * FROM audit_log"),
    ]);
    expect(records).toContain("m1");
    expect(records).not.toContain("green tea");
  } finally {
    db.close();
  }
});
