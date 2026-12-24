import type { SessionId } from "@june/contracts/ids";
import { type StreamEvent, streamEventSchema } from "@june/contracts/stream";
import { expect, test, vi } from "vitest";
import type { JuneClient, StreamOptions } from "../client.ts";
import { createFakeClient, type FakeClientOptions } from "../fake.ts";
import { manualClock, steppingClock } from "./manual-clock.ts";

const fake = (options: FakeClientOptions = {}) =>
  createFakeClient({ clock: steppingClock(), seed: { threads: [] }, ...options });

async function start(client: JuneClient, text: string) {
  const { sessionId } = await client.threads.create();
  await client.messages.send(sessionId, { text });
  return sessionId;
}

async function collect(events: AsyncIterable<StreamEvent>) {
  const all: StreamEvent[] = [];
  for await (const event of events) all.push(event);
  return all;
}

async function run(client: JuneClient, text: string, options?: StreamOptions) {
  const id = await start(client, text);
  return { id, events: await collect(client.stream(id, options)) };
}

/** The event types of a Turn, a run of deltas as one. Trace steps have tests of their own. */
const types = (events: readonly StreamEvent[]) =>
  events
    .map((e) => e.type)
    .filter((type) => type !== "trace_step")
    .filter((type, i, all) => type !== "delta" || all[i - 1] !== "delta");

const textOf = (events: readonly StreamEvent[]) =>
  events.map((e) => (e.type === "delta" ? e.text : "")).join("");

test("streams a tool call, its result, the reply and done, in order", async () => {
  const { events } = await run(fake(), "Route to the depot");

  expect(types(events)).toEqual([
    "meta",
    "thinking",
    "tool_call",
    "tool_result",
    "tool_call",
    "tool_result",
    "delta",
    "done",
  ]);
  expect(events.map((e) => e.id)).toEqual(events.map((_, i) => i + 1));
  expect(events.every((e) => streamEventSchema.safeParse(e).success)).toBe(true);
  expect(textOf(events)).toMatch(/^The depot\. \d\.\d km by the rail cut\./);
});

test("warns when the noise count finds many weepers", async () => {
  const { events } = await run(fake({ seed: { threads: [], random: 5 } }), "Count the noise");

  expect(types(events)).toEqual([
    "meta",
    "thinking",
    "tool_call",
    "tool_result",
    "delta",
    "warn",
    "done",
  ]);
});

test("answers help without calling a tool", async () => {
  const { events } = await run(fake(), "What can you do?");

  expect(types(events)).toEqual(["meta", "thinking", "delta", "done"]);
  expect(textOf(events)).toMatch(/^I plan routes, count the noise/);
});

test("the same seed gives the same events", async () => {
  const options = { seed: { threads: [], random: 7 } };

  const first = await run(fake(options), "Anything out there?");
  const second = await run(fake(options), "Anything out there?");

  expect(second.events).toEqual(first.events);
});

test("stores the reply and its tool calls, and titles the thread", async () => {
  const client = fake();

  const { id, events } = await run(client, "Count the noise");

  const [reply, asked] = (await client.messages.list(id)).items;
  expect(asked).toMatchObject({ role: "user", content: "Count the noise" });
  expect(reply).toMatchObject({ role: "assistant", content: textOf(events), partial: false });
  expect(reply?.toolCalls).toMatchObject([{ tool: "noise.count", ok: true }]);
  expect((await client.threads.list()).items[0]?.title).toBe("Count the noise");
});

test("yields only the events after lastEventId", async () => {
  const client = fake();
  const { id, events } = await run(client, "help");

  const rest = await collect(client.stream(id, { lastEventId: 3 }));

  expect(rest).toEqual(events.slice(3));
});

test.each(["stream", "send"] as const)(
  "aborting the %s signal ends the reading, and the Turn runs on",
  async (which) => {
    const client = fake();
    const controller = new AbortController();
    const { sessionId } = await client.threads.create();
    const signal = controller.signal;
    await client.messages.send(sessionId, { text: "help" }, which === "send" ? { signal } : {});

    const seen: StreamEvent[] = [];
    for await (const event of client.stream(sessionId, which === "stream" ? { signal } : {})) {
      seen.push(event);
      if (event.type === "delta") controller.abort();
    }

    expect(types(seen)).toEqual(["meta", "thinking", "delta"]);
    await vi.waitFor(async () => {
      const [reply] = (await client.messages.list(sessionId)).items;
      expect(reply).toMatchObject({ role: "assistant", partial: false });
    });
  },
);

test("cancel ends the Turn with a cancelled done and stores what it had replied", async () => {
  const client = fake();
  const sessionId = await start(client, "help");

  const seen: StreamEvent[] = [];
  let answer: unknown;
  for await (const event of client.stream(sessionId)) {
    seen.push(event);
    if (event.type === "delta" && !answer) answer = await client.cancel(sessionId);
  }

  expect(answer).toEqual({ cancelled: true });
  expect(seen.at(-1)).toEqual({
    type: "done",
    id: seen.length,
    partial: true,
    stopReason: "cancelled",
  });
  const [reply] = (await client.messages.list(sessionId)).items;
  expect(reply).toMatchObject({ role: "assistant", content: textOf(seen), partial: true });
  expect(await client.cancel(sessionId)).toEqual({ cancelled: false });
});

test("cancel lets a running tool finish, and keeps its result", async () => {
  const client = fake();
  const sessionId = await start(client, "Route to the depot");

  const seen: StreamEvent[] = [];
  for await (const event of client.stream(sessionId)) {
    seen.push(event);
    if (event.type === "tool_call") await client.cancel(sessionId);
  }

  expect(types(seen)).toEqual(["meta", "thinking", "tool_call", "tool_result", "done"]);
  const [asked] = (await client.messages.list(sessionId)).items;
  expect(asked?.toolCalls).toMatchObject([{ ok: true }]);
});

test("cancelling a thread that is not there is not_found", async () => {
  await expect(fake().cancel("nowhere" as SessionId)).rejects.toMatchObject({ kind: "not_found" });
});

test("abort ends a stream that is waiting for the next event", async () => {
  const controller = new AbortController();
  const stuck = { now: () => 0, sleep: () => new Promise<void>(() => {}) };
  const client = fake({ clock: stuck });
  const id = await start(client, "help");

  const seen: StreamEvent[] = [];
  for await (const event of client.stream(id, { signal: controller.signal })) {
    seen.push(event);
    if (event.type === "thinking") setTimeout(() => controller.abort(), 0);
  }

  expect(types(seen)).toEqual(["meta", "thinking"]);
});

test("resumes after a forced disconnect without losing or repeating an event", async () => {
  const whole = await run(fake(), "help");

  const dropped = await run(fake({ faults: { disconnect: { after: 4, times: 3 } } }), "help");

  expect(dropped.events).toEqual(whole.events);
});

test("backs off between reconnects, then gives up with a network error", async () => {
  const manual = manualClock();
  let slept: readonly number[] = [];
  const sleep = (ms: number) => {
    slept = [...slept, ms];
    return manual.sleep(ms);
  };
  const clock = { now: manual.now, sleep };
  const client = fake({ clock, faults: { disconnect: { after: 0, times: 10 } } });
  const id = await start(client, "help");

  await expect(collect(client.stream(id, { lastEventId: 1 }))).rejects.toMatchObject({
    kind: "network",
  });
  expect(slept.filter((ms) => [250, 1000, 4000].includes(ms))).toEqual([250, 1000, 4000]);
});

test("a disconnect before any event id is a network error", async () => {
  const client = fake({ faults: { disconnect: { after: 0 } } });
  const id = await start(client, "help");

  await expect(collect(client.stream(id))).rejects.toMatchObject({ kind: "network" });
});

test("passes a forced Turn error through as an event, once", async () => {
  const error = { code: "model_unavailable", message: "The model is down." } as const;
  const client = fake({ faults: { turnError: error } });

  const failed = await run(client, "help");
  const next = await run(client, "help");

  expect(failed.events.at(-1)).toMatchObject({ type: "error", ...error });
  expect((await client.messages.list(failed.id)).items.map((m) => m.role)).toEqual(["user"]);
  expect(next.events.at(-1)?.type).toBe("done");
});

test("replays the Turn of a repeated idempotency key", async () => {
  const client = fake();
  const { sessionId } = await client.threads.create();
  const input = { text: "help", idempotencyKey: "k1" };
  await client.messages.send(sessionId, input);
  const first = await collect(client.stream(sessionId));

  await client.messages.send(sessionId, input);
  const replay = await collect(client.stream(sessionId));

  expect(replay.map((e) => e.type)).toEqual(["meta", "delta", "done"]);
  expect(textOf(replay)).toBe(textOf(first));
  expect(replay.at(-1)).toMatchObject({ replayed: true, partial: false });
  expect((await client.messages.list(sessionId)).items).toHaveLength(2);
});

test("rejects a repeated idempotency key while its Turn is running", async () => {
  const client = fake();
  const { sessionId } = await client.threads.create();
  await client.messages.send(sessionId, { text: "help", idempotencyKey: "k1" });

  await expect(
    client.messages.send(sessionId, { text: "help", idempotencyKey: "k1" }),
  ).rejects.toMatchObject({ kind: "validation" });
});

test("rejects an empty message as validation", async () => {
  const client = fake();
  const { sessionId } = await client.threads.create();

  await expect(client.messages.send(sessionId, { text: "" })).rejects.toMatchObject({
    kind: "validation",
  });
});

test("streaming a thread with no Turn is not_found", async () => {
  const client = fake();
  const { sessionId } = await client.threads.create();

  await expect(collect(client.stream(sessionId))).rejects.toMatchObject({ kind: "not_found" });
});

test("speed divides the time a Turn takes", async () => {
  const elapsed = async (speed: number) => {
    const clock = manualClock();
    const before = clock.now();
    await run(fake({ clock, speed }), "help");
    return clock.now() - before;
  };

  expect(await elapsed(2)).toBe((await elapsed(1)) / 2);
  expect(await elapsed(Number.POSITIVE_INFINITY)).toBe(0);
});

test("a stream opened with an aborted signal yields nothing", async () => {
  const client = fake();
  const id = await start(client, "help");

  const seen = await collect(client.stream(id, { signal: AbortSignal.abort() }));

  expect(seen).toEqual([]);
  expect(types(await collect(client.stream(id))).at(-1)).toBe("done");
});

test("ends the replay of a Turn that stored no reply with a partial done", async () => {
  const client = fake({
    speed: Number.POSITIVE_INFINITY,
    faults: { turnError: { code: "internal", message: "No." } },
  });
  const { sessionId } = await client.threads.create();
  await client.messages.send(sessionId, { text: "help", idempotencyKey: "k1" });
  await collect(client.stream(sessionId));

  await client.messages.send(sessionId, { text: "help", idempotencyKey: "k1" });
  const replay = await collect(client.stream(sessionId));

  expect(replay.map((e) => e.type)).toEqual(["meta", "done"]);
  expect(replay.at(-1)).toMatchObject({ replayed: true, partial: true });
});
