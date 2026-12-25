import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { ContextBuilder, SoulProvider } from "@june/context";
import { fakeClock, fakeIds } from "@june/core";
import type { AuditEntry, IAuditLog } from "@june/core";
import { InProcessEventBus } from "@june/events";
import { FakeModelGateway, type FakeStep } from "@june/gateway";
import {
  ArgsRedactionCheck,
  GuardPipeline,
  PiiPatternCheck,
  SecretPatternCheck,
  SizeCapCheck,
} from "@june/guard";
import { InMemorySpanExporter, Tracer } from "@june/obs";
import { SessionManager } from "@june/session";
import {
  InMemoryRunRepository,
  InMemoryScheduleRepository,
  JuneDb,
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
import { inputGate } from "../shared/gates.ts";
import { passThroughGates } from "../shared/pass-through-gates.ts";
import { contextTools, createTestLoop } from "../shared/test-loop.ts";

const CANARY_KEY = "sk-canary0123456789abcdefghijklmnop";
const MAX_CHARS = 200;
const script: FakeStep[] = [
  { type: "delta", text: "ok" },
  { type: "usage", model: "m", usage: { inputTokens: 1, outputTokens: 1 } },
];

let dir: string;
let db: JuneDb;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "june-gate1-"));
  db = JuneDb.open(join(dir, "june.db"));
});

afterEach(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

async function setup() {
  const entries: AuditEntry[] = [];
  const audit: IAuditLog = { append: async (entry) => void entries.push(entry) };
  const gateway = new FakeModelGateway(script);
  const sessions = new SessionManager(
    new SqliteSessionRepository(db),
    new SqliteMessageRepository(db),
    fakeIds(),
    fakeClock(),
  );
  const gate1 = new GuardPipeline(
    1,
    [new SizeCapCheck(MAX_CHARS), new SecretPatternCheck(), new PiiPatternCheck()],
    audit,
    new InProcessEventBus(),
    fakeClock(),
  );
  const tracer = new Tracer(new InMemorySpanExporter(), fakeClock());
  const testLoop = createTestLoop({ gateway, audit, tracer });
  const app = createHonoApp({
    audit,
    tracer,
    sessions,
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
    ...testLoop,
    context: new ContextBuilder({
      soul: await SoulProvider.load("p.md", async () => "SOUL"),
      window: { windowTokens: 1000, reserveTokens: 0 },
      ...contextTools(testLoop.loop),
    }),
    gates: { ...passThroughGates, input: inputGate(gate1, tracer) },
  });
  const { sessionId } = (await (await app.request("/sessions", { method: "POST" })).json()) as {
    sessionId: string;
  };
  const send = (content: string) =>
    app.request(`/sessions/${sessionId}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ content }),
    });
  return { gateway, sessions, sessionId, entries, send };
}

test("a pasted canary key reaches neither the model request nor the stored message", async () => {
  const { gateway, sessions, sessionId, send } = await setup();

  const res = await send(`use ${CANARY_KEY} please`);
  await res.text();

  expect(JSON.stringify(gateway.calls)).not.toContain("canary");
  const stored = await sessions.history("local", sessionId);
  expect(JSON.stringify(stored)).not.toContain("canary");
  expect(stored[0]).toMatchObject({
    role: "user",
    content: "use [REDACTED:openai_key] please",
    redactions: [{ kind: "openai_key", count: 1 }],
  });
});

test("redaction writes an audit row with a hash and no content", async () => {
  const { entries, send } = await setup();

  await (await send(`mail me@example.com ${CANARY_KEY}`)).text();

  const redacted = entries.filter((e) => e.action === "gate.redacted");
  expect(redacted).toHaveLength(1);
  expect(redacted[0]?.payloadHash).toMatch(/^[0-9a-f]{64}$/);
  expect(JSON.stringify(entries)).not.toContain("canary");
  expect(JSON.stringify(entries)).not.toContain("example.com");
});

test("oversize input returns 422, starts no stream and stores nothing", async () => {
  const { gateway, sessions, sessionId, entries, send } = await setup();

  const res = await send("x".repeat(MAX_CHARS + 1));

  expect(res.status).toBe(422);
  expect(res.headers.get("content-type")).toContain("application/json");
  expect(gateway.calls).toHaveLength(0);
  expect(await sessions.history("local", sessionId)).toEqual([]);
  expect(entries.map((e) => e.action)).toEqual(["gate.denied"]);
});
