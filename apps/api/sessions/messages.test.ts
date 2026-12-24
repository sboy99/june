import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { ContextBuilder, SoulProvider } from "@june/context";
import { fakeClock, fakeIds } from "@june/core";
import type { IMetrics, LoopEvent } from "@june/core";
import { FakeModelGateway, type FakeStep, ModelProviderError } from "@june/gateway";
import { ArgsRedactionCheck } from "@june/guard";
import { InMemoryMetrics, InMemorySpanExporter, Tracer } from "@june/obs";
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
import { ReplyBlockedError, type TurnGates } from "@june/turn";

import { createHonoApp } from "../hono.ts";
import { noAffect } from "../shared/empty-affect.ts";
import { noFeedback } from "../shared/empty-feedback.ts";
import { emptyMemoryAdmin, noLearning, noMemoryWrites } from "../shared/empty-memory-admin.ts";
import { emptySkills } from "../shared/empty-skills.ts";
import { passThroughGates } from "../shared/pass-through-gates.ts";
import { contextTools, createTestLoop } from "../shared/test-loop.ts";

let dir: string;
let db: JuneDb;
let exporter: InMemorySpanExporter;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "june-msg-"));
  db = JuneDb.open(join(dir, "june.db"));
  exporter = new InMemorySpanExporter();
});

afterEach(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

const reply = (...texts: string[]): FakeStep[] => [
  ...texts.map((text): FakeStep => ({ type: "delta", text })),
  { type: "usage", model: "m", usage: { inputTokens: 3, outputTokens: 2 } },
];

async function setup(script: readonly FakeStep[], gates?: TurnGates, metrics?: IMetrics) {
  const gateway = new FakeModelGateway(script);
  const audit = new SqliteAuditLog(db);
  const tracer = new Tracer(exporter, fakeClock());
  const testLoop = createTestLoop({ gateway, audit, tracer });
  const app = createHonoApp({
    audit,
    tracer,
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
    ...testLoop,
    context: new ContextBuilder({
      soul: await SoulProvider.load("p.md", async () => "SOUL"),
      window: { windowTokens: 1000, reserveTokens: 0 },
      ...contextTools(testLoop.loop),
    }),
    gates: gates ?? passThroughGates,
    ...(metrics ? { metrics } : {}),
  });
  const created = await app.request("/sessions", { method: "POST" });
  const { sessionId } = (await created.json()) as { sessionId: string };
  const send = (content: unknown, id = sessionId) =>
    app.request(`/sessions/${id}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ content }),
    });
  return { app, gateway, sessionId, send };
}

interface SseEvent {
  event: string;
  data: Record<string, unknown>;
}

const parseSse = (text: string): SseEvent[] =>
  text
    .split("\n\n")
    .filter((block) => block.trim() !== "")
    .map((block) => {
      const lines = block.split("\n");
      const event = lines.find((l) => l.startsWith("event: "))!.slice("event: ".length);
      const data = lines.find((l) => l.startsWith("data: "))!.slice("data: ".length);
      return { event, data: JSON.parse(data) as Record<string, unknown> };
    });

const passInput: TurnGates["input"] = async (content) => ({
  action: "allow",
  text: content,
  redactions: [],
});

test("streams meta first, then deltas, then done, and stores both messages", async () => {
  const { send, sessionId } = await setup(reply("Hel", "lo"));

  const res = await send("hi");
  const events = parseSse(await res.text());

  expect(res.headers.get("content-type")).toContain("text/event-stream");
  expect(events.map((e) => e.event)).toEqual(["meta", "delta", "delta", "done"]);
  expect(events[0]!.data).toMatchObject({ sessionId });
  expect(events[3]!.data).toEqual({
    model: "m",
    usage: { inputTokens: 3, outputTokens: 2 },
    partial: false,
    stopReason: "end",
    steps: 1,
  });
  const rows = db.rows("messages");
  expect(rows.map((r) => [r.role, r.content, r.partial])).toEqual([
    ["user", "hi", 0],
    ["assistant", "Hello", 0],
  ]);
  expect(events[0]!.data.turnId).toBe(rows[0]!.id as string);
  expect(events[0]!.data.traceId).toBe(rows[0]!.trace_id as string);
});

test("sends a content-free thinking event when the model reasons, and keeps it out of the stored reply", async () => {
  const { send } = await setup([{ type: "thinking" }, ...reply("Hello")]);

  const events = parseSse(await (await send("hi")).text());

  expect(events.map((e) => e.event)).toEqual(["meta", "thinking", "delta", "done"]);
  expect(events[1]!.data).toEqual({});
  expect(db.rows("messages").map((r) => r.content)).toEqual(["hi", "Hello"]);
});

test("a finished turn leaves one memory.extract job named after its turn", async () => {
  const { send, sessionId } = await setup(reply("Hello"));

  const events = parseSse(await (await send("hi")).text());

  const { turnId, traceId } = events[0]!.data as { turnId: string; traceId: string };
  const jobs = db.rows("jobs").filter((j) => j.kind === "memory.extract");
  expect(jobs).toHaveLength(1);
  expect(jobs[0]).toMatchObject({
    id: `memory.extract:${turnId}`,
    kind: "memory.extract",
    status: "pending",
  });
  expect(JSON.parse(jobs[0]!.payload as string)).toEqual({
    userId: "local",
    sessionId,
    turnId,
    traceId,
    principal: "user",
  });
});

test("a finished turn also leaves one feedback.classify job named after its turn, in the same commit", async () => {
  const { send, sessionId } = await setup(reply("Hello"));

  const events = parseSse(await (await send("hi")).text());

  const { turnId, traceId } = events[0]!.data as { turnId: string; traceId: string };
  const jobs = db.rows("jobs").filter((j) => j.kind === "feedback.classify");
  expect(jobs).toHaveLength(1);
  expect(jobs[0]).toMatchObject({ id: `feedback.classify:${turnId}`, status: "pending" });
  expect(JSON.parse(jobs[0]!.payload as string)).toEqual({
    userId: "local",
    sessionId,
    turnId,
    traceId,
    principal: "user",
  });
});

test("the second message sends the soul and the first exchange to the model", async () => {
  const { send, gateway } = await setup(reply("ok"));

  await (await send("one")).text();
  await (await send("two")).text();

  expect(gateway.calls[1]!.request.messages).toEqual([
    { role: "system", content: "SOUL" },
    { role: "user", content: "one" },
    { role: "assistant", content: "ok" },
    { role: "user", content: "two" },
  ]);
});

test("unknown session gives 404 with no stream and nothing stored", async () => {
  const { send, gateway } = await setup(reply("x"));

  const res = await send("hi", "nope");

  expect(res.status).toBe(404);
  expect(res.headers.get("content-type")).toContain("application/json");
  expect(gateway.calls).toHaveLength(0);
  expect(db.rows("messages")).toHaveLength(0);
});

test("invalid body gives 400 with no stream", async () => {
  const { send, gateway, app, sessionId } = await setup(reply("x"));

  const empty = await send("");
  const wrongType = await send(42);
  const notJson = await app.request(`/sessions/${sessionId}/messages`, {
    method: "POST",
    body: "{{",
  });

  expect([empty.status, wrongType.status, notJson.status]).toEqual([400, 400, 400]);
  expect(gateway.calls).toHaveLength(0);
});

test("a Gate 1 deny gives 422 before any stream or storage", async () => {
  const gates: TurnGates = {
    input: async () => ({ action: "deny", message: "too big" }),
    reply: (s) => s,
  };
  const { send } = await setup(reply("x"), gates);

  const res = await send("hi");

  expect(res.status).toBe(422);
  expect(db.rows("messages")).toHaveLength(0);
});

test("a reply guard sees the model stream and its output is what the client gets", async () => {
  const gates: TurnGates = {
    input: passInput,
    reply: async function* (stream) {
      for await (const chunk of stream) {
        yield chunk.type === "delta" ? { ...chunk, text: chunk.text.toUpperCase() } : chunk;
      }
    },
  };
  const { send } = await setup(reply("abc"), gates);

  const events = parseSse(await (await send("hi")).text());

  expect(events[1]).toEqual({ event: "delta", data: { text: "ABC" } });
  expect(db.rows("messages")[1]).toMatchObject({ content: "ABC" });
});

test("a model failure after the first chunk ends with a safe error and a partial message", async () => {
  const { send } = await setup([
    { type: "delta", text: "par" },
    { fail: new ModelProviderError("secret provider detail sk-abc") },
  ]);

  const text = await (await send("hi")).text();
  const events = parseSse(text);

  expect(events.map((e) => e.event)).toEqual(["meta", "delta", "error"]);
  expect(events[2]!.data.code).toBe("model_unavailable");
  expect(text).not.toContain("sk-abc");
  expect(db.rows("messages")[1]).toMatchObject({ role: "assistant", content: "par", partial: 1 });
  const audit = db.rows("audit_log");
  expect(audit.map((r) => [r.action, r.user_id])).toEqual([["turn.aborted", "local"]]);
  expect(audit[0]!.session_id).toBeTruthy();
});

test("a failed Turn records its latency with outcome failed", async () => {
  const metrics = new InMemoryMetrics();
  const { send } = await setup(
    [{ type: "delta", text: "par" }, { fail: new ModelProviderError("down") }],
    undefined,
    metrics,
  );

  await (await send("hi")).text();

  expect(metrics.histogramSummary("turn.latency_ms", { outcome: "failed" })?.count).toBe(1);
});

test("a cancelled Turn records its latency with outcome partial", async () => {
  const metrics = new InMemoryMetrics();
  const { app, send, sessionId } = await setup(
    [{ type: "delta", text: "one " }, { delayMs: 150 }, { type: "delta", text: "two" }],
    undefined,
    metrics,
  );
  const response = await send("hi");
  const reader = response.body!.getReader();
  const decoder = new TextDecoder();
  let seen = "";
  while (!seen.includes("event: delta")) seen += decoder.decode((await reader.read()).value);

  await app.request(`/sessions/${sessionId}/cancel`, { method: "POST" });
  while (!(await reader.read()).done);

  expect(metrics.histogramSummary("turn.latency_ms", { outcome: "partial" })?.count).toBe(1);
});

test("a guard failure maps to its own error code", async () => {
  const gates: TurnGates = {
    input: passInput,
    reply: async function* (): AsyncGenerator<LoopEvent> {
      yield* [];
      throw new ReplyBlockedError("blocked");
    },
  };
  const { send } = await setup(reply("x"), gates);

  const events = parseSse(await (await send("hi")).text());

  expect(events.at(-1)).toMatchObject({ event: "error", data: { code: "gate4_blocked" } });
});

test("gate 4 redactions are stored on the assistant message", async () => {
  const gates: TurnGates = {
    input: passInput,
    reply: async function* (stream, _envelope, turn) {
      turn.onRedactions([{ kind: "openai_key", count: 1 }]);
      turn.onRedactions([{ kind: "openai_key", count: 2 }]);
      yield* stream;
    },
  };
  const { send } = await setup(reply("x"), gates);

  await (await send("hi")).text();

  const assistant = db.rows("messages").find((r) => r.role === "assistant");
  expect(JSON.parse(String(assistant!.redactions))).toEqual([{ kind: "openai_key", count: 3 }]);
});

test("the gateway call and gate 4 nest under the turn's spans", async () => {
  let gateParentId: string | undefined;
  const gates: TurnGates = {
    input: passInput,
    reply: (stream, _envelope, turn) => {
      gateParentId = (turn.parent as unknown as { spanId: string }).spanId;
      return stream;
    },
  };
  const { send, gateway } = await setup(reply("x"), gates);

  await (await send("hi")).text();

  const root = exporter.spans.find((s) => s.name === "turn")!;
  const loopSpan = exporter.spans.find((s) => s.name === "loop")!;
  const stepSpan = exporter.spans.find((s) => s.name === "step")!;
  expect(gateParentId).toBe(root.spanId);
  expect(loopSpan.parentSpanId).toBe(root.spanId);
  expect(stepSpan.parentSpanId).toBe(loopSpan.spanId);
  expect((gateway.calls[0]!.request.parentSpan as unknown as { spanId: string }).spanId).toBe(
    stepSpan.spanId,
  );
});

test("one trace per turn covers the stored rows and the named spans", async () => {
  const { send } = await setup(reply("x"));

  const events = parseSse(await (await send("hi")).text());

  const traceId = events[0]!.data.traceId;
  const names = exporter.spans.filter((s) => s.traceId === traceId).map((s) => s.name);
  expect(names).toEqual(
    expect.arrayContaining(["session.load", "gate1", "context.build", "loop", "step", "turn"]),
  );
  for (const row of db.rows("messages")) {
    expect(row).toMatchObject({ user_id: "local", trace_id: traceId });
    expect(row.session_id).toBeTruthy();
  }
});

test("POST /sessions returns 201 with an id and stores the session for the configured user", async () => {
  const { app } = await setup(reply("x"));

  const res = await app.request("/sessions", {
    method: "POST",
    headers: { "x-user-id": "mallory" },
  });

  expect(res.status).toBe(201);
  const { sessionId } = (await res.json()) as { sessionId: string };
  expect(db.rows("sessions").find((row) => row.id === sessionId)).toMatchObject({
    user_id: "local",
    channel: "api",
  });
});

test("an invalid body gets 400 even when the session does not exist", async () => {
  const { send, gateway } = await setup(reply("x"));

  const res = await send("", "nope");

  expect(res.status).toBe(400);
  expect(gateway.calls).toHaveLength(0);
});

/** Well past Bun's default 10s idle timeout, which fires a little late. */
const SILENT_TURN_MS = 13_000;
const SILENT_TURN_TEST_TIMEOUT_MS = 25_000;

test(
  "keeps the stream open while a Turn is silent for longer than Bun's default idle timeout",
  async () => {
    // Arrange: a Turn that waits (as it does for an Approval or a slow tool) between two deltas.
    const { app, sessionId } = await setup([
      { type: "delta", text: "before" },
      { delayMs: SILENT_TURN_MS },
      { type: "delta", text: "after" },
      { type: "usage", model: "m", usage: { inputTokens: 1, outputTokens: 1 } },
    ]);
    const server = Bun.serve({ port: 0, fetch: app.fetch });

    // Act
    const res = await fetch(`http://127.0.0.1:${server.port}/sessions/${sessionId}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ content: "hi" }),
    });
    const text = await res.text();
    await server.stop(true);

    // Assert
    expect(text).toContain("event: done");
  },
  SILENT_TURN_TEST_TIMEOUT_MS,
);
