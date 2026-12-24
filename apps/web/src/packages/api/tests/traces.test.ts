import { tracedRunListSchema, traceSchema } from "@june/contracts/traces";
import { expect, test } from "vitest";
import { createFakeClient } from "../fake.ts";
import { manualClock } from "./manual-clock.ts";

const fake = (seed = {}) => createFakeClient({ seed, clock: manualClock() });

async function run(client: ReturnType<typeof fake>, text: string) {
  const { sessionId } = await client.threads.create();
  await client.messages.send(sessionId, { text });
  for await (const _ of client.stream(sessionId));
  return sessionId;
}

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
