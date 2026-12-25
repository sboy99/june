import { afterEach, beforeEach, expect, test } from "bun:test";

import { type StreamEvent, streamEventSchema } from "@june/contracts/stream";
import {
  tracedRunListSchema,
  traceSchema,
  type TraceStep,
  traceStepSchema,
} from "@june/contracts/traces";
import { fakeClock, type IModelGateway } from "@june/core";
import {
  FakeModelGateway,
  type FakeStep,
  ModelGateway,
  type ModelStreamProvider,
  OpenAiCompatProvider,
} from "@june/gateway";
import { Tracer } from "@june/obs";
import { SystemClock } from "@june/platform";
import { JuneDb, SqliteTraceStore } from "@june/store";

import { createEvalApp } from "../../../evals/support/eval-app.ts";
import { createExtractionWorker, extractorReply } from "../../../evals/support/extraction.ts";
import {
  answer as runAnswer,
  createRunWorker,
  FIRE_MS,
  seedSchedule,
} from "../../../evals/support/runs.ts";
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
    "message.store": "context",
    loop: "context",
    step: "context",
    chat: "llm",
    gate4: "context",
    reply: "reply",
  });
  expect(byName.get("gate1")!.code).toBe("hi june");
  expect(byName.get("gate1")!.rows).toContainEqual({ key: "gate 1", value: "allow" });
  expect(byName.get("reply")!.code).toBe("Hello");
  expect(byName.get("gate4")!.rows).toContainEqual({ key: "gate 4", value: "allow" });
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
    "tool.no.such.tool",
    "tool",
    "denied",
  ]);
  expect(steps.find((s) => s.name === "gate2")!.status).toBe("denied");
});

test("a call Gate 2 allows with redacted args says redact, on its gate2 and tool steps", async () => {
  const { send, listTraces, stepsOf } = await setup([
    call("files.list", { path: "sam@example.com" }),
    answer("done"),
  ]);

  await send("list it");

  const [trace] = await listTraces();
  const steps = await stepsOf(trace!.id);
  const said = steps.flatMap((s) =>
    s.rows.filter((row) => row.key === "gate 2").map((row) => [s.name, row.value]),
  );
  expect(said).toEqual([
    ["gate2", "redact"],
    ["tool.files.list", "redact"],
  ]);
  expect(JSON.stringify(steps)).not.toContain("sam@example.com");
});

/** The SSE frames of a response body, as they arrive. */
async function* framesOf(res: Response): AsyncGenerator<{ event: string; data: unknown }> {
  let held = "";
  for await (const chunk of res.body!.pipeThrough(new TextDecoderStream())) {
    held += chunk;
    const parts = held.split("\n\n");
    held = parts.pop()!;
    for (const part of parts) {
      const event = /^event: (.*)$/m.exec(part)?.[1];
      const data = /^data: (.*)$/m.exec(part)?.[1];
      if (event && data) yield { event, data: JSON.parse(data) };
    }
  }
}

const eventsOf = (body: string) =>
  body.split("\n\n").flatMap((part) => {
    const type = /^event: (.*)$/m.exec(part)?.[1];
    const data = /^data: (.*)$/m.exec(part)?.[1];
    return type && data ? [streamEventSchema.parse({ type, ...JSON.parse(data) })] : [];
  });

const traceStepsOf = (events: readonly StreamEvent[]) =>
  events.flatMap((e) => (e.type === "trace_step" ? [e] : []));

test("a Turn streams its steps after meta, ending as they are stored", async () => {
  const { send, listTraces, stepsOf } = await setup([
    call("files.list", { path: "." }),
    answer("done"),
  ]);

  const events = eventsOf(await send("list my files"));

  const [trace] = await listTraces();
  expect(events[0]!.type).toBe("meta");
  expect(events.at(-1)!.type).toBe("done");
  const streamed = traceStepsOf(events);
  expect(new Set(streamed.map((e) => e.traceId))).toEqual(new Set([trace!.id]));
  const latest = new Map(streamed.map((e) => [e.step.id, e.step]));
  const stored = await stepsOf(trace!.id);
  expect([...latest.values()].sort(byId)).toEqual([...stored].sort(byId));
});

const byId = (a: TraceStep, b: TraceStep) => a.id.localeCompare(b.id);

test("mid-Turn, the run is listed and its open steps are streamed and read as running", async () => {
  const { app, sessionId, listTraces, stepsOf } = await setup([
    [{ delayMs: 200 }, { type: "delta", text: "slow" }],
  ]);
  const res = await app.request(`/sessions/${sessionId}/messages`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ content: "hi" }),
  });

  const frames = framesOf(res);
  let loop: TraceStep | undefined;
  while (!loop) {
    const next = await frames.next();
    if (next.done) throw new Error("the Turn ended without a running loop step");
    if (next.value.event !== "trace_step") continue;
    const { step } = next.value.data as { step: unknown };
    const parsed = traceStepSchema.parse(step);
    if (parsed.name === "loop") loop = parsed;
  }

  expect(loop.status).toBe("running");
  const [trace] = await listTraces();
  const steps = await stepsOf(trace!.id);
  expect(steps[0]).toMatchObject({ name: "turn", status: "running", startMs: 0 });
  expect(steps.find((s) => s.name === "loop")).toMatchObject({ status: "running" });
  for await (const _ of frames);
  expect((await stepsOf(trace!.id)).every((s) => s.status === "ok")).toBe(true);
});

/** The production gateway, which opens `chat` spans, over scripted model Steps. */
function scriptedGateway(steps: FakeStep[][]): IModelGateway {
  const tracer = new Tracer(new SqliteTraceStore(db), new SystemClock());
  return new ModelGateway(
    FakeModelGateway.steps(steps) as unknown as ModelStreamProvider,
    { main: "big-model", small: "tiny-model" },
    tracer,
    new SystemClock(),
  );
}

test("each llm step shows what the model put out: the calls it asked for, then the reply", async () => {
  const gateway = scriptedGateway([call("files.list", { path: "." }), answer("two files")]);
  const { send, listTraces, stepsOf, exporter } = await setup([], USER_ID, gateway);

  await send("list my files");

  const [trace] = await listTraces();
  const llm = (await stepsOf(trace!.id)).filter((s) => s.kind === "llm");
  expect(llm.map((s) => s.code)).toEqual(['files.list {\n  "path": "."\n}', "two files"]);
  expect(JSON.stringify(exporter.spans)).not.toContain("two files");
});

const FACT = { op: "add", kind: "semantic", content: "The user likes tea", importance: 0.8 };

test("the Turn's worker jobs and their state writes join its trace, with the Gate 3 verdict", async () => {
  const { send, listTraces, stepsOf } = await setup([answer("noted")]);
  await send("I like tea");
  const worker = createExtractionWorker({
    db,
    gateway: FakeModelGateway.steps([extractorReply(FACT)]),
  });

  await worker.runner.drain();

  const [trace] = await listTraces();
  const byName = new Map((await stepsOf(trace!.id)).map((s) => [s.name, s]));
  expect(byName.get("job.memory.extract")!.kind).toBe("job");
  expect(byName.get("extract.apply")!.kind).toBe("state");
  expect(byName.get("extract.apply")!.rows).toContainEqual({ key: "gate 3", value: "allow" });
  expect(byName.get("message.store")!.kind).toBe("context");
});

test("a message Gate 1 denies is a trace of its own, without the text, and only its user's", async () => {
  const owner = await setup([]);
  const secretive = "x".repeat(100_000);
  await owner.send(secretive);

  const [trace] = await owner.listTraces();
  const steps = await owner.stepsOf(trace!.id);

  expect(trace!.prompt).toBe("Message blocked at Gate 1.");
  const gate = steps.find((s) => s.name === "gate1")!;
  expect(gate.status).toBe("denied");
  expect(gate.rows).toContainEqual({ key: "gate 1", value: "deny" });
  expect(JSON.stringify(steps)).not.toContain("xxxx");
  const other = await setup([], "someone-else");
  expect((await other.get(`/traces/${trace!.id}`)).status).toBe(404);
  expect((await other.get(`/traces?sessionId=${owner.sessionId}`)).body).toEqual([]);
});

test("a scheduled Run's trace is listed in the thread it reported to", async () => {
  const schedule = await seedSchedule(db, USER_ID);
  const worker = await createRunWorker({
    db,
    gateway: FakeModelGateway.steps(runAnswer("inbox is quiet") as FakeStep[][]),
    clock: fakeClock(FIRE_MS),
    userId: USER_ID,
  });
  await worker.scheduler.tick();
  await worker.worker.runner.drain();
  const { get, stepsOf } = await setup([]);

  const listed = tracedRunListSchema.parse(
    (await get(`/traces?sessionId=${schedule.originSessionId}`)).body,
  );

  expect(listed.map((t) => [t.prompt, t.sessionId as string])).toEqual([
    ["summarize my inbox", schedule.originSessionId],
  ]);
  const names = (await stepsOf(listed[0]!.id)).map((s) => s.name);
  expect(names).toContain("job.schedule.run");
});

test("a model-invented tool name stays out of the spans and their errors", async () => {
  const { send, listTraces, stepsOf, exporter } = await setup([
    call("stolen.secret.name", {}),
    answer("could not"),
  ]);

  await send("do it");

  expect(JSON.stringify(exporter.spans)).not.toContain("stolen.secret.name");
  const [trace] = await listTraces();
  const refused = (await stepsOf(trace!.id)).find((s) => s.callId !== undefined)!;
  expect(refused.name).toBe("tool.stolen.secret.name");
});

test("a call the user denies keeps Gate 2's ask, and shows the denial under the tool's name", async () => {
  const { app, sessionId, listTraces, stepsOf } = await setup([
    call("files.write", { path: "a.txt", content: "x" }),
    answer("not written"),
  ]);
  const res = await app.request(`/sessions/${sessionId}/messages`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ content: "write it" }),
  });
  const frames = framesOf(res);
  let approvalId: string | undefined;
  while (!approvalId) {
    const next = await frames.next();
    if (next.done) throw new Error("the Turn ended without an ask");
    if (next.value.event !== "approval_required") continue;
    ({ approvalId } = next.value.data as { approvalId: string });
  }
  const [running] = await listTraces();
  const waiting = (await stepsOf(running!.id)).find((s) => s.callId !== undefined)!;
  expect([waiting.name, waiting.kind]).toEqual(["approval.wait", "context"]);

  await app.request(`/approvals/${approvalId}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ decision: "deny", sessionId }),
  });
  for await (const _ of frames);

  const refused = (await stepsOf(running!.id)).find((s) => s.name === "tool.files.write")!;
  expect(refused.status).toBe("denied");
  expect(refused.rows).toContainEqual({ key: "gate 2", value: "ask" });
  expect(refused.rows).toContainEqual({ key: "approval", value: "denied" });
});

test.each([
  ["redact", "The user mails sam@example.com"],
  ["deny", "x".repeat(100_000)],
])("a write Gate 3 would %s says so on its step", async (verdict, content) => {
  const { send, listTraces, stepsOf } = await setup([answer("noted")]);
  await send("remember this");
  const worker = createExtractionWorker({
    db,
    gateway: FakeModelGateway.steps([extractorReply({ ...FACT, content })]),
  });

  await worker.runner.drain();

  const [trace] = await listTraces();
  const apply = (await stepsOf(trace!.id)).find((s) => s.name === "extract.apply");
  expect(apply?.rows).toContainEqual({ key: "gate 3", value: verdict });
});

const INPUTS = [
  ["allow", "summarize my inbox", "summarize my inbox"],
  ["redact", "mail sam@example.com", "mail [REDACTED:email]"],
  ["deny", "x".repeat(100_000), undefined],
] as const;

/** The one step that says what Gate 1 decided. */
const gate1Of = (steps: readonly TraceStep[]) => {
  const decided = steps.filter((s) => s.rows.some((row) => row.key === "gate 1"));
  expect(decided.map((s) => [s.name, s.kind])).toEqual([["gate1", "input"]]);
  return decided[0]!;
};

test.each(INPUTS)(
  "a chat Turn's input Gate 1 would %s shows that on its gate1 step",
  async (verdict, content, shown) => {
    const { send, listTraces, stepsOf } = await setup([answer("noted")]);

    await send(content);

    const [trace] = await listTraces();
    const gate = gate1Of(await stepsOf(trace!.id));
    expect(gate.rows).toContainEqual({ key: "gate 1", value: verdict });
    expect(gate.status).toBe(verdict === "deny" ? "denied" : "ok");
    expect(gate.code).toBe(shown);
  },
);

test.each(INPUTS)(
  "a Run's prompt Gate 1 would %s shows that on its gate1 step",
  async (verdict, prompt, shown) => {
    const schedule = await seedSchedule(db, USER_ID, { prompt });
    const worker = await createRunWorker({
      db,
      gateway: FakeModelGateway.steps(runAnswer("noted") as FakeStep[][]),
      clock: fakeClock(FIRE_MS),
      userId: USER_ID,
    });
    await worker.scheduler.tick();
    await worker.worker.runner.drain();
    const { get, stepsOf } = await setup([]);

    const [trace] = tracedRunListSchema.parse(
      (await get(`/traces?sessionId=${schedule.originSessionId}`)).body,
    );
    const gate = gate1Of(await stepsOf(trace!.id));
    expect(gate.rows).toContainEqual({ key: "gate 1", value: verdict });
    expect(gate.status).toBe(verdict === "deny" ? "denied" : "ok");
    expect(gate.code).toBe(shown);
  },
);

const LEAKY = "the key is sk-canary0123456789abcdefghijklmnop";

/** Every step that says what Gate 4 decided, with what it said. */
const gate4Of = (steps: readonly TraceStep[]) =>
  steps.flatMap((s) =>
    s.rows.filter((row) => row.key === "gate 4").map((row) => [s.name, row.value]),
  );

test("a chat Turn's redacted reply is said once, on its gate4 step", async () => {
  const { send, listTraces, stepsOf } = await setup([answer(LEAKY)]);

  await send("hi");

  const [trace] = await listTraces();
  expect(gate4Of(await stepsOf(trace!.id))).toEqual([["gate4", "redact"]]);
});

test("a Run's redacted reply is said once, on its gate4 step", async () => {
  const schedule = await seedSchedule(db, USER_ID);
  const worker = await createRunWorker({
    db,
    gateway: FakeModelGateway.steps(runAnswer(LEAKY) as FakeStep[][]),
    clock: fakeClock(FIRE_MS),
    userId: USER_ID,
  });
  await worker.scheduler.tick();
  await worker.worker.runner.drain();
  const { get, stepsOf } = await setup([]);

  const [trace] = tracedRunListSchema.parse(
    (await get(`/traces?sessionId=${schedule.originSessionId}`)).body,
  );
  expect(gate4Of(await stepsOf(trace!.id))).toEqual([["gate4", "redact"]]);
});
