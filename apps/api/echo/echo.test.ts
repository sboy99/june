import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { ContextBuilder, SoulProvider } from "@june/context";
import { fakeClock, fakeIds } from "@june/core";
import { FakeModelGateway } from "@june/gateway";
import { ArgsRedactionCheck } from "@june/guard";
import { InMemorySpanExporter, Tracer } from "@june/obs";
import { SessionManager } from "@june/session";
import {
  InMemoryRunRepository,
  InMemoryScheduleRepository,
  JuneDb,
  SqliteAuditLog,
  SqliteMessageRepository,
  SqliteSessionReader,
  SqliteSessionRepository,
  SqliteTraceStore,
} from "@june/store";

import { createHonoApp } from "../hono.ts";
import { noAffect } from "../shared/empty-affect.ts";
import { noFeedback } from "../shared/empty-feedback.ts";
import { emptyMemoryAdmin, noLearning, noMemoryWrites } from "../shared/empty-memory-admin.ts";
import { emptySkills } from "../shared/empty-skills.ts";
import { passThroughGates } from "../shared/pass-through-gates.ts";
import { createTestLoop } from "../shared/test-loop.ts";

let dir: string;
let db: JuneDb;
let exporter: InMemorySpanExporter;
let app: ReturnType<typeof createHonoApp>;

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "june-api-"));
  db = JuneDb.open(join(dir, "june.db"));
  exporter = new InMemorySpanExporter();
  app = createHonoApp({
    audit: new SqliteAuditLog(db),
    tracer: new Tracer(exporter, fakeClock()),
    sessions: new SessionManager(
      new SqliteSessionRepository(db),
      new SqliteMessageRepository(db),
      fakeIds(),
      fakeClock(),
    ),
    userId: "local",
    traces: new SqliteTraceStore(db),
    history: new SqliteSessionReader(db),
    admin: emptyMemoryAdmin,
    ...noMemoryWrites,
    feedback: noFeedback,
    affect: noAffect,
    learning: noLearning,
    ...emptySkills,
    schedules: new InMemoryScheduleRepository(),
    scheduleTextCheck: new ArgsRedactionCheck(),
    runs: new InMemoryRunRepository(),
    ...createTestLoop({
      gateway: new FakeModelGateway([]),
      audit: new SqliteAuditLog(db),
      tracer: new Tracer(exporter, fakeClock()),
    }),
    context: new ContextBuilder({
      soul: await SoulProvider.load("p.md", async () => "soul"),
      window: { windowTokens: 1000, reserveTokens: 0 },
    }),
    gates: passThroughGates,
  });
});

afterEach(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

const post = (headers: Record<string, string> = {}) =>
  app.request("/echo", {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify({ hello: "world" }),
  });

test("echo yields one trace and one audit row with user and session ids", async () => {
  const res = await post({ "x-user-id": "alice", "x-session-id": "sess-1" });

  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({ hello: "world" });
  expect(exporter.spans).toHaveLength(1);
  const rows = db.rows("audit_log");
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({
    user_id: "alice",
    session_id: "sess-1",
    principal: "user",
    trace_id: exporter.spans[0]!.traceId,
  });
});

test("defaults user to local and generates a session id when headers are absent", async () => {
  await post();

  const [row] = db.rows("audit_log");
  expect(row).toMatchObject({ user_id: "local", principal: "user" });
  expect(String(row!.session_id).length).toBeGreaterThan(0);
});

test("audit row stores a hash, never the raw payload", async () => {
  await post();

  const [row] = db.rows("audit_log");
  expect(JSON.stringify(row)).not.toContain("world");
});
