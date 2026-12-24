import type { LiveEvent } from "@june/contracts/events";
import { sessionIdSchema } from "@june/contracts/ids";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { createHttpClient, type JuneClient } from "../client.ts";
import { createFakeClient } from "../fake.ts";
import { steppingClock } from "./manual-clock.ts";

const BASE = "http://june.test";
const READY = 'event: ready\ndata: {"type":"ready"}\n\n';
const MEMORY = 'event: memory_changed\ndata: {"type":"memory_changed"}\n\n';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

/** An SSE response with these chunks, which then ends, or stays open and silent. */
function stream(chunks: readonly string[], end: "close" | "hang" = "close") {
  const encoder = new TextEncoder();
  return new Response(
    new ReadableStream<Uint8Array>({
      start(controller) {
        for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
        if (end === "close") controller.close();
      },
    }),
  );
}

/** A `fetch` that answers each request with the next response, then like the last one forever. */
function stubFetch(...responses: (() => Response | Error)[]) {
  const sent: { url: string; headers: Headers }[] = [];
  const fetch = async (input: string | URL | Request, init: RequestInit = {}) => {
    const next = (responses[sent.length] ?? responses.at(-1))?.();
    sent.push({ url: String(input), headers: new Headers(init.headers) });
    if (!next || next instanceof Error) throw next;
    return next;
  };
  return { client: createHttpClient({ baseUrl: BASE, token: "tok", fetch }), sent };
}

/** Reads `count` events, running the timers that reconnects wait on. */
async function take(client: JuneClient, count: number) {
  const controller = new AbortController();
  const seen: LiveEvent["type"][] = [];
  const reading = (async () => {
    for await (const event of client.events(controller.signal)) {
      seen.push(event.type);
      if (seen.length === count) controller.abort();
    }
  })();
  // Handled at once: a refusal comes while the timers run, before anything awaits it.
  reading.catch(() => undefined);
  await vi.advanceTimersByTimeAsync(120_000);
  controller.abort();
  await reading;
  return seen;
}

test("reads the events with the bearer token, skipping heartbeats and unknown types", async () => {
  const unknown = 'event: sky_changed\ndata: {"type":"sky_changed"}\n\n';
  const { client, sent } = stubFetch(() => stream([READY, ": ping\n\n", unknown, MEMORY], "hang"));

  expect(await take(client, 2)).toEqual(["ready", "memory_changed"]);

  expect(sent[0]?.url).toBe(`${BASE}/events`);
  expect(sent[0]?.headers.get("Authorization")).toBe("Bearer tok");
});

test("reconnects when a stream ends, the network fails or the server errs, for good", async () => {
  const down = () => new TypeError("offline");
  const broken = () => new Response("", { status: 503 });
  const { client, sent } = stubFetch(
    () => stream([READY]),
    ...Array.from({ length: 10 }, () => down),
    broken,
    () => stream([READY]),
  );

  expect(await take(client, 2)).toEqual(["ready", "ready"]);
  expect(sent).toHaveLength(13);
});

test("reconnects a stream that has been silent for over 15 seconds", async () => {
  const { client, sent } = stubFetch(() => stream([READY], "hang"));

  const seen = await take(client, 2);

  expect(seen).toEqual(["ready", "ready"]);
  expect(sent).toHaveLength(2);
});

test("backs off from a June that says ready and then drops at once", async () => {
  const { client, sent } = stubFetch(() => stream([READY]));
  const controller = new AbortController();
  const reading = (async () => {
    for await (const _ of client.events(controller.signal));
  })();

  await vi.advanceTimersByTimeAsync(10_000);
  controller.abort();
  await reading;

  // At once, then after 250ms, 1s and 4s.
  expect(sent).toHaveLength(4);
});

test("stops with the error when the token is refused", async () => {
  const { client, sent } = stubFetch(() => Response.json({ error: "no" }, { status: 401 }));

  await expect(take(client, 1)).rejects.toMatchObject({ kind: "unauthorized" });
  expect(sent).toHaveLength(1);
});

test("lists asks with the query it is given", async () => {
  const { client, sent } = stubFetch(() => Response.json([]));

  await client.approvals.list({ sessionId: sessionIdSchema.parse("a/b"), status: "pending" });
  await client.approvals.list();

  expect(sent.map((request) => request.url)).toEqual([
    `${BASE}/approvals?sessionId=a%2Fb&status=pending`,
    `${BASE}/approvals`,
  ]);
});

test("the fake tells of an ask and its answer, a Memory and a Run", async () => {
  vi.useRealTimers();
  const client = createFakeClient({ clock: steppingClock(), seed: { threads: [] } });
  const controller = new AbortController();
  const events = client.events(controller.signal)[Symbol.asyncIterator]();
  // Stored messages tell of their thread changing, which this test is not about.
  const next = async (): Promise<LiveEvent | undefined> => {
    const { value } = await events.next();
    return value?.type === "message_changed" ? next() : value;
  };
  expect(await next()).toEqual({ type: "ready" });

  await client.memory.create({ kind: "semantic", content: "tea: green" });
  expect(await next()).toEqual({ type: "memory_changed" });

  const { sessionId } = await client.threads.create();
  await client.messages.send(sessionId, { text: "delete depot cache" });
  for await (const event of client.stream(sessionId)) {
    if (event.type !== "approval_required") continue;
    const asked = { type: "approval_changed", approvalId: event.approvalId, sessionId };
    expect(await next()).toEqual({ ...asked, status: "pending" });
    await client.approvals.decide(event.approvalId, { sessionId, decision: "deny" });
    expect(await next()).toEqual({ ...asked, status: "denied" });
  }

  const made = await client.schedules.create({ cron: "0 9 * * *", prompt: "report" });
  expect(await next()).toEqual({ type: "schedule_changed" });
  await client.schedules.runNow(made.id);
  expect(await next()).toMatchObject({
    type: "job_changed",
    scheduleId: made.id,
    status: "running",
  });

  controller.abort();
  expect(await events.next()).toMatchObject({ done: true });
});
