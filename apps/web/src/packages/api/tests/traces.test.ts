import type { StreamEvent } from "@june/contracts/stream";
import { type TraceStep, tracedRunListSchema, traceSchema } from "@june/contracts/traces";
import { expect, test } from "vitest";
import { createFakeClient } from "../fake.ts";
import { manualClock, steppingClock } from "./manual-clock.ts";

const fake = (seed = {}) => createFakeClient({ seed, clock: manualClock() });

async function run(client: ReturnType<typeof fake>, text: string) {
  const { sessionId } = await client.threads.create();
  await client.messages.send(sessionId, { text });
  for await (const _ of client.stream(sessionId));
  return sessionId;
}

/** Every step that says what Gate 4 decided. */
const gate4Of = (steps: readonly TraceStep[]) =>
  steps.flatMap((s) =>
    s.rows.filter((r) => r.key === "gate 4").map((r) => [s.name, s.kind, r.value]),
  );

test("traces a Turn step by step, under the trace id of its messages", async () => {
  const client = fake();

  const sessionId = await run(client, "remember the tap is broken");

  const [traced] = tracedRunListSchema.parse(await client.traces.list({ sessionId }));
  expect(traced).toMatchObject({ sessionId, prompt: "remember the tap is broken" });
  const [reply] = (await client.messages.list(sessionId)).items;
  expect(traced?.id).toBe(reply?.traceId);
  if (!traced) return;
  const steps = traceSchema.parse(await client.traces.get(traced.id));
  expect(steps.map((s) => [s.kind, s.status])).toEqual([
    ["input", "ok"],
    ["context", "ok"],
    ["llm", "ok"],
    ["tool", "ok"],
    ["llm", "ok"],
    ["state", "ok"],
    ["context", "ok"],
    ["reply", "ok"],
  ]);
  expect(steps.map((s) => s.startMs)).toEqual(
    steps.map((_, i) => steps.slice(0, i).reduce((sum, s) => sum + s.durationMs, 0)),
  );
});

test("lists seeded traces newest first, and by thread", async () => {
  const step = {
    id: "p1",
    name: "Reply",
    kind: "reply" as const,
    startMs: 0,
    durationMs: 5,
    status: "ok" as const,
    rows: [],
  };
  const client = fake({
    traces: [
      { id: "t1", sessionId: "s1", prompt: "a", startedAt: "2026-01-01T00:00:00.000Z", steps: [] },
      { id: "t2", sessionId: "s2", prompt: "b", steps: [step] },
    ],
  });

  const all = await client.traces.list();

  expect(all.map((t) => t.id)).toEqual(["t2", "t1"]);
  expect((await client.traces.list({ sessionId: all[1]?.sessionId })).map((t) => t.id)).toEqual([
    "t1",
  ]);
  const [newest] = all;
  if (newest) expect(await client.traces.get(newest.id)).toEqual([step]);
});

test("has the prototype's trace of the sample reply when none is seeded", async () => {
  const client = createFakeClient({ clock: manualClock() });

  const [sample] = await client.traces.list();

  if (!sample) throw new Error("no trace");
  const { items } = await client.messages.list(sample.sessionId);
  const reply = items.find((message) => message.toolCalls?.length);
  expect(reply?.traceId).toBe(sample.id);
  expect((await client.traces.get(sample.id)).map((s) => s.name)).toContain("route.plan");
});

test("says what each step did: rows, code, gate verdicts and the tool call it ran", async () => {
  const client = fake();

  const sessionId = await run(client, "remember the tap is broken");

  const [reply] = (await client.messages.list(sessionId)).items;
  if (!reply?.traceId) throw new Error("no reply");
  const steps = await client.traces.get(reply.traceId);
  const rowsOf = (kind: string) =>
    Object.fromEntries(steps.find((s) => s.kind === kind)?.rows.map((r) => [r.key, r.value]) ?? []);
  expect(steps.find((s) => s.kind === "tool")?.callId).toBe(reply.toolCalls?.[0]?.callId);
  expect(rowsOf("input")).toMatchObject({ "gate 1": "pass" });
  expect(rowsOf("llm")).toMatchObject({ model: "claude-sonnet-5-5", "stop reason": "tool_use" });
  expect(Object.keys(rowsOf("llm"))).toEqual([
    "model",
    "tokens in",
    "tokens out",
    "latency",
    "stop reason",
  ]);
  expect(rowsOf("tool")).toMatchObject({ "gate 2": "allow" });
  expect(rowsOf("state")).toMatchObject({ "gate 3": "pass" });
  expect(gate4Of(steps)).toEqual([["gate4", "context", "pass"]]);
  // Gate 4's step says nothing but its verdict.
  expect(steps.every((s) => s.rows.length > 0 && (s.name === "gate4" || s.code))).toBe(true);
});

test("the sample trace can be inspected, and names the sample reply's tool call", async () => {
  const client = createFakeClient({ clock: manualClock() });
  const { items } = await client.messages.list((await client.traces.list())[0]?.sessionId as never);
  const reply = items.find((message) => message.toolCalls?.length);
  if (!reply?.traceId) throw new Error("no sample reply");

  const steps = await client.traces.get(reply.traceId);

  expect(reply.toolCalls?.map((c) => c.callId)).toContain(
    steps.find((s) => s.kind === "tool")?.callId,
  );
  expect(gate4Of(steps)).toEqual([["gate4", "context", "pass"]]);
  expect(steps.every((s) => s.rows.length > 0 && (s.name === "gate4" || s.code))).toBe(true);
});

/** Sends a message and reads June's answer, giving `seen` each event as it comes. */
async function watch(text: string, seen: (event: StreamEvent) => Promise<void> | void) {
  const client = createFakeClient({ seed: {}, clock: steppingClock() });
  const { sessionId } = await client.threads.create();
  await client.messages.send(sessionId, { text });
  for await (const event of client.stream(sessionId)) await seen(event);
  return { client, sessionId };
}

test("streams each step as pending, then running, then done", async () => {
  const moves = new Map<string, string[]>();
  const running: string[] = [];

  await watch("remember the tap is broken", (event) => {
    if (event.type !== "trace_step") return;
    const { name, status } = event.step;
    moves.set(name, [...(moves.get(name) ?? []), status]);
    if (status === "running") running.push(name);
  });

  expect([...moves.values()]).toEqual(Array(moves.size).fill(["pending", "running", "ok"]));
  expect(running).toEqual([...moves.keys()]);
  expect(running).toHaveLength(8);
});

test("serves a Turn's trace while it runs, and ends with what was streamed", async () => {
  const client = createFakeClient({ seed: {}, clock: steppingClock() });
  const { sessionId } = await client.threads.create();
  await client.messages.send(sessionId, { text: "remember the tap is broken" });
  const streamed = new Map<string, TraceStep>();
  let midway: readonly string[] = [];

  for await (const event of client.stream(sessionId)) {
    if (event.type !== "trace_step") continue;
    streamed.set(event.step.id, event.step);
    if (event.step.kind !== "tool" || event.step.status !== "running") continue;
    const [run] = await client.traces.list({ sessionId });
    expect(run?.id).toBe(event.traceId);
    midway = (await client.traces.get(event.traceId)).map((s) => s.status);
  }

  expect(midway).toEqual(["ok", "ok", "ok", "running", "pending", "pending", "pending", "pending"]);
  const [run] = await client.traces.list({ sessionId });
  if (!run) throw new Error("no run");
  expect(await client.traces.get(run.id)).toEqual([...streamed.values()]);
});

test("drops from a cancelled Turn's trace the steps it never reached", async () => {
  const client = createFakeClient({ seed: {}, clock: steppingClock() });
  const { sessionId } = await client.threads.create();
  await client.messages.send(sessionId, { text: "remember the tap is broken" });

  for await (const event of client.stream(sessionId)) {
    if (event.type === "trace_step" && event.step.kind === "tool") {
      if (event.step.status === "running") await client.cancel(sessionId);
    }
  }

  const [run] = await client.traces.list({ sessionId });
  if (!run) throw new Error("no run");
  const steps = await client.traces.get(run.id);
  expect(steps.map((s) => [s.kind, s.status])).toEqual([
    ["input", "ok"],
    ["context", "ok"],
    ["llm", "ok"],
    ["tool", "ok"],
  ]);
});
