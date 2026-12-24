import { afterEach, beforeEach, expect, test } from "bun:test";

import { tracedRunListSchema, traceSchema } from "@june/contracts/traces";
import type { IModelGateway } from "@june/core";
import { FakeModelGateway, type FakeStep, ModelGateway, OpenAiCompatProvider } from "@june/gateway";
import { Tracer } from "@june/obs";
import { SystemClock } from "@june/platform";
import { JuneDb, SqliteTraceStore } from "@june/store";

import { createEvalApp } from "../../../evals/support/eval-app.ts";
import { type LocalLlmServer, startLocalLlmServer } from "../../../src/gateway/local-llm-server.ts";

const USER_ID = "me";
const WITH_USAGE = await Bun.file(
  new URL("../../../src/gateway/fixtures/with-usage.sse", import.meta.url),
).text();

let db: JuneDb;
beforeEach(() => {
  db = JuneDb.open(":memory:");
});
let server: LocalLlmServer | undefined;
afterEach(() => {
  server?.stop();
  db.close();
});

async function setup(
  steps: FakeStep[][],
  userId = USER_ID,
  gateway: IModelGateway = FakeModelGateway.steps(steps),
) {
  const { app, exporter } = await createEvalApp({ db, userId, gateway });
  const created = await app.request("/sessions", { method: "POST" });
  const { sessionId } = (await created.json()) as { sessionId: string };
  const send = async (content: string) => {
    const res = await app.request(`/sessions/${sessionId}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ content }),
    });
    return res.text();
  };
  const get = async (path: string) => {
    const res = await app.request(path);
    return { status: res.status, body: (await res.json()) as unknown };
  };
  const listTraces = async () =>
    tracedRunListSchema.parse((await get(`/traces?sessionId=${sessionId}`)).body);
  const stepsOf = async (traceId: string) =>
    traceSchema.parse((await get(`/traces/${traceId}`)).body);
  return { app, exporter, sessionId, send, get, listTraces, stepsOf };
}

/** The production gateway over a local model server: only it opens `chat` spans. */
function realGateway(): IModelGateway {
  server = startLocalLlmServer({ body: WITH_USAGE });
  const provider = new OpenAiCompatProvider({ baseUrl: server.baseUrl, apiKey: "key" });
  const tracer = new Tracer(new SqliteTraceStore(db), new SystemClock());
  return new ModelGateway(
    provider,
    { main: "big-model", small: "tiny-model" },
    tracer,
    new SystemClock(),
  );
}

const answer = (text: string): FakeStep[] => [{ type: "delta", text }];

test("the thread's Turns are listed newest first with their prompt", async () => {
  const { send, listTraces, sessionId } = await setup([answer("one"), answer("two")]);

  await send("first prompt");
  await send("second prompt");

  const listed = await listTraces();
  expect(listed.map((t) => t.prompt)).toEqual(["second prompt", "first prompt"]);
  expect(listed.map((t) => t.sessionId as string)).toEqual([sessionId, sessionId]);
});

test("a Turn's steps match its spans one to one", async () => {
  const { send, listTraces, stepsOf, exporter } = await setup([answer("hello")]);

  await send("hi");

  const [trace] = await listTraces();
  const steps = await stepsOf(trace!.id);
  const spans = exporter.spans.filter((s) => s.traceId === trace!.id);
  expect(steps.map((s) => s.id as string).sort()).toEqual(spans.map((s) => s.spanId).sort());
  expect(steps.map((s) => s.name).sort()).toEqual(spans.map((s) => s.name).sort());
  expect(steps[0]!.name).toBe("turn");
  expect(steps[0]!.startMs).toBe(0);
});

test("an unknown trace and another user's trace are both 404", async () => {
  const owner = await setup([answer("hello")]);
  await owner.send("hi");
  const [trace] = await owner.listTraces();
  const other = await setup([], "someone-else");

  expect((await other.get(`/traces/${trace!.id}`)).status).toBe(404);
  expect((await owner.get("/traces/nope")).status).toBe(404);
  expect((await other.get(`/traces?sessionId=${owner.sessionId}`)).body).toEqual([]);
});

const call = (toolName: string, args: Record<string, unknown>, callId = "call-1"): FakeStep[] => [
  { type: "tool_call", callId, toolName, args },
];

test("an answered Turn has input, state, llm and reply steps with their content", async () => {
  const { send, listTraces, stepsOf } = await setup([], USER_ID, realGateway());

  await send("hi june");

  const [trace] = await listTraces();
  const steps = await stepsOf(trace!.id);
  const byName = new Map(steps.map((s) => [s.name, s]));
  expect(Object.fromEntries(steps.map((s) => [s.name, s.kind]))).toEqual({
    turn: "context",
    "session.load": "context",
    gate1: "input",
    "context.build": "context",
    "tools.select": "context",
    recall: "context",
    "message.store": "state",
    loop: "context",
    step: "context",
    chat: "llm",
    gate4: "context",
    reply: "reply",
  });
  expect(byName.get("gate1")!.code).toBe("hi june");
  expect(byName.get("gate1")!.rows).toContainEqual({ key: "gate 1", value: "allow" });
  expect(byName.get("reply")!.code).toBe("Hello");
  expect(byName.get("reply")!.rows).toContainEqual({ key: "gate 4", value: "allow" });
  expect(byName.get("loop")!.rows).toContainEqual({ key: "stop reason", value: "end" });
  const chat = byName.get("chat")!;
  expect(chat.rows.map((r) => r.key)).toEqual(
    expect.arrayContaining(["model", "tokens in", "tokens out", "latency", "stop reason"]),
  );
  expect(chat.rows).toContainEqual({ key: "stop reason", value: "end_turn" });
});

test("a tool step carries its callId, gate 2 verdict, args and output", async () => {
  const { send, listTraces, stepsOf } = await setup([
    call("files.list", { path: "." }),
    answer("done"),
  ]);

  await send("list my files");

  const [trace] = await listTraces();
  const steps = await stepsOf(trace!.id);
  const tool = steps.find((s) => s.name === "tool.files.list")!;
  expect(tool.kind).toBe("tool");
  expect(tool.callId as string).toBe("call-1");
  expect(tool.rows).toContainEqual({ key: "gate 2", value: "allow" });
  expect(tool.code).toContain('"path": "."');
  expect(steps.find((s) => s.name === "gate2")!.rows).toContainEqual({
    key: "gate 2",
    value: "allow",
  });
  expect(steps.filter((s) => s.callId !== undefined)).toHaveLength(1);
});

test("a call Gate 2 refuses is a denied tool step with its callId", async () => {
  const { send, listTraces, stepsOf } = await setup([
    call("no.such.tool", {}),
    answer("could not"),
  ]);

  await send("do it");

  const [trace] = await listTraces();
  const steps = await stepsOf(trace!.id);
  const refused = steps.find((s) => s.callId !== undefined)!;
  expect([refused.name, refused.kind, refused.status]).toEqual([
    "tool_call.refused",
    "tool",
    "denied",
  ]);
  expect(steps.find((s) => s.name === "gate2")!.status).toBe("denied");
});
