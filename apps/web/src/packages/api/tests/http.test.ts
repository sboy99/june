import { approvalIdSchema, memoryIdSchema, sessionIdSchema } from "@june/contracts/ids";
import type { StreamEvent } from "@june/contracts/stream";
import { expect, test, vi } from "vitest";
import { createHttpClient } from "../client.ts";
import { deferForgets } from "../deferred.ts";

const ID = sessionIdSchema.parse("s1");
const BASE = "http://june.test";

interface Sent {
  readonly url: string;
  readonly method: string;
  readonly headers: Headers;
  readonly body: unknown;
}

/** A `fetch` that answers each request with the next response, and records what was asked. */
function stubFetch(...responses: (Response | Error)[]) {
  const sent: Sent[] = [];
  const fetch = async (input: string | URL | Request, init: RequestInit = {}) => {
    const next = responses[sent.length];
    sent.push({
      url: String(input),
      method: init.method ?? "GET",
      headers: new Headers(init.headers),
      body: init.body,
    });
    if (next instanceof Error) throw next;
    if (!next) throw new Error("no response left");
    return next;
  };
  return { fetch, sent };
}

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  Response.json(body, { status, headers });

/** An SSE response whose body arrives in these chunks, and then ends or breaks. */
function sse(chunks: readonly string[], end: "close" | "break" = "close") {
  const encoder = new TextEncoder();
  let index = 0;
  return new Response(
    new ReadableStream<Uint8Array>({
      pull(controller) {
        const chunk = chunks[index++];
        if (chunk !== undefined) controller.enqueue(encoder.encode(chunk));
        else if (end === "close") controller.close();
        else controller.error(new TypeError("terminated"));
      },
    }),
    { headers: { "Content-Type": "text/event-stream" } },
  );
}

const META = 'event: meta\ndata: {"sessionId":"s1","turnId":"t1","traceId":"tr1"}\n\n';
const delta = (text: string) => `event: delta\ndata: ${JSON.stringify({ text })}\n\n`;
const DONE =
  'event: done\ndata: {"model":"m","usage":{"inputTokens":1,"outputTokens":1},' +
  '"partial":false,"stopReason":"end","steps":1}\n\n';

const clientWith = (...responses: (Response | Error)[]) => {
  const stub = stubFetch(...responses);
  return { client: createHttpClient({ baseUrl: BASE, fetch: stub.fetch }), sent: stub.sent };
};

async function collect(events: AsyncIterable<StreamEvent>) {
  const all: StreamEvent[] = [];
  for await (const event of events) all.push(event);
  return all;
}

async function streamed(response: Response) {
  const { client } = clientWith(response);
  await client.messages.send(ID, { text: "hi" });
  return collect(client.stream(ID));
}

test("asks for a page under the base URL, with the bearer token", async () => {
  const stub = stubFetch(json({ items: [], nextCursor: null }));
  const client = createHttpClient({ baseUrl: `${BASE}/api/`, token: "tok", fetch: stub.fetch });

  await client.messages.list(sessionIdSchema.parse("a/b"), { limit: 2, cursor: "c=" });

  expect(stub.sent[0]?.url).toBe(`${BASE}/api/sessions/a%2Fb/messages?cursor=c%3D&limit=2`);
  expect(stub.sent[0]?.headers.get("Authorization")).toBe("Bearer tok");
});

test("sends no Authorization header without a token", async () => {
  const { client, sent } = clientWith(json({ items: [], nextCursor: null }));

  await client.threads.list();

  expect(sent[0]?.url).toBe(`${BASE}/sessions`);
  expect(sent[0]?.headers.has("Authorization")).toBe(false);
});

test("posts a message with its idempotency key", async () => {
  const { client, sent } = clientWith(sse([META, DONE]));

  await client.messages.send(ID, { text: "hi", idempotencyKey: "k1" });

  expect(sent[0]).toMatchObject({ method: "POST", url: `${BASE}/sessions/s1/messages` });
  expect(sent[0]?.body).toBe('{"content":"hi"}');
  expect(sent[0]?.headers.get("Idempotency-Key")).toBe("k1");
  expect(sent[0]?.headers.get("Content-Type")).toBe("application/json");
});

test("posts a message's attachments beside its content", async () => {
  const { client, sent } = clientWith(sse([META, DONE]));
  const attachments = [{ type: "memory" as const, memoryId: memoryIdSchema.parse("m1") }];

  await client.messages.send(ID, { text: "hi", attachments });

  expect(sent[0]?.body).toBe('{"content":"hi","attachments":[{"type":"memory","memoryId":"m1"}]}');
});

test.each([
  [400, "validation"],
  [401, "unauthorized"],
  [404, "not_found"],
  [409, "validation"],
  [422, "validation"],
  [429, "server"],
  [500, "server"],
] as const)("maps a %i response to %s, with the server's words", async (status, kind) => {
  const { client } = clientWith(json({ error: "boom" }, status));

  await expect(client.threads.list()).rejects.toMatchObject({ kind, status, message: "boom" });
});

test("keeps the retry delay of a rate limit", async () => {
  const limited = json({ error: "rate limit exceeded" }, 429, { "Retry-After": "7" });
  const { client } = clientWith(limited);

  await expect(client.messages.send(ID, { text: "hi" })).rejects.toMatchObject({ retryAfter: 7 });
});

test("maps an error response that is not the error envelope by its status", async () => {
  const { client } = clientWith(new Response("404 Not Found", { status: 404 }));

  await expect(client.threads.create()).rejects.toMatchObject({ kind: "not_found", status: 404 });
});

test("maps a failed request to network", async () => {
  const { client } = clientWith(new TypeError("fetch failed"));

  await expect(client.threads.list()).rejects.toMatchObject({ kind: "network" });
});

test.each([
  ["not JSON", new Response("<html>")],
  ["the wrong shape", json({ items: [{ id: "s1" }], nextCursor: null })],
])("maps a response that is %s to server", async (_, response) => {
  const { client } = clientWith(response);

  await expect(client.threads.list()).rejects.toMatchObject({ kind: "server", status: 200 });
});

test("reads events split across chunks, skipping heartbeats", async () => {
  const text = `: ping\n\n${META}${delta("héllo")}: ping\n\n${DONE}`.replaceAll("\n", "\r\n");
  const events = await streamed(sse(Array.from(text)));

  expect(events.map((e) => e.type)).toEqual(["meta", "delta", "done"]);
  expect(events[1]).toEqual({ type: "delta", text: "héllo" });
});

test("passes an error event through", async () => {
  const error = 'event: error\ndata: {"code":"internal","message":"Sorry."}\n\n';

  const events = await streamed(sse([META, error]));

  expect(events.at(-1)).toEqual({ type: "error", code: "internal", message: "Sorry." });
});

test.each([
  ["breaks", sse([META, delta("a")], "break")],
  ["ends before done", sse([META, delta("a")])],
])("a stream that %s is a network error", async (_, response) => {
  await expect(streamed(response)).rejects.toMatchObject({ kind: "network" });
});

test("a replay that only has its meta ends without an error", async () => {
  const replay = sse([META]);
  replay.headers.set("Idempotent-Replay", "true");

  expect((await streamed(replay)).map((e) => e.type)).toEqual(["meta"]);
});

test.each([
  ["data that is not JSON", "event: delta\ndata: {\n\n"],
  ["an unknown event", "event: surprise\ndata: {}\n\n"],
])("maps %s in the stream to server", async (_, frame) => {
  await expect(streamed(sse([META, frame]))).rejects.toMatchObject({ kind: "server" });
});

test("gives the same events to a second reader, after its lastEventId", async () => {
  const numbered = [1, 2].map((id) => `event: delta\ndata: {"id":${id},"text":"${id}"}\n\n`);
  const { client } = clientWith(sse([...numbered, DONE]));
  await client.messages.send(ID, { text: "hi" });

  const first = await collect(client.stream(ID));
  const again = await collect(client.stream(ID, { lastEventId: 1 }));

  expect(first.map((e) => e.type)).toEqual(["delta", "delta", "done"]);
  expect(again).toEqual(first.slice(1));
});

test("aborting the signal aborts the request behind the stream", async () => {
  const controller = new AbortController();
  let requestSignal: AbortSignal | undefined;
  const client = createHttpClient({
    baseUrl: BASE,
    fetch: async (_, init) => {
      requestSignal = init?.signal ?? undefined;
      return sse([META, delta("a"), DONE]);
    },
  });
  await client.messages.send(ID, { text: "hi" });

  for await (const _ of client.stream(ID, { signal: controller.signal })) controller.abort();

  expect(requestSignal?.aborted).toBe(true);
});

test("streaming a thread nothing was sent to is not_found", async () => {
  const { client } = clientWith();

  await expect(collect(client.stream(ID))).rejects.toMatchObject({ kind: "not_found" });
});

test("the areas the server has no routes for are not implemented", async () => {
  const { client, sent } = clientWith();
  const { schedules, jobRuns, traces } = client;

  const calls = [schedules, jobRuns, traces].flatMap((area) =>
    Object.values(area as unknown as Record<string, () => Promise<unknown>>),
  );

  expect(calls).toHaveLength(8);
  for (const call of calls) await expect(call()).rejects.toThrow("not implemented");
  expect(sent).toEqual([]);
});

test("sends the forget of a page being left as a request that outlives it", async () => {
  const sent: RequestInit[] = [];
  const client = createHttpClient({
    baseUrl: BASE,
    fetch: async (_, init = {}) => {
      sent.push(init);
      return new Response(null, { status: 204 });
    },
  });
  const id = memoryIdSchema.parse("m/1");

  await client.memory.forget(id);
  await client.memory.forget(id, { keepalive: true });

  expect(sent.map((init) => [init.method, init.keepalive])).toEqual([
    ["DELETE", false],
    ["DELETE", true],
  ]);
});

test("a deferred forget reaches the API with keepalive when the page is left", async () => {
  const page = new EventTarget();
  const { fetch, sent } = stubFetch(new Response(null, { status: 204 }));
  const inits: RequestInit[] = [];
  const client = deferForgets(
    createHttpClient({
      baseUrl: BASE,
      fetch: (input, init = {}) => {
        inits.push(init);
        return fetch(input, init);
      },
    }),
    { page },
  );
  const done = client.memory.forget(memoryIdSchema.parse("m/1"));

  page.dispatchEvent(new Event("pagehide"));

  // Sent while `pagehide` is still being handled: nothing later is sure to run.
  expect(sent.map((r) => [r.method, r.url])).toEqual([["DELETE", `${BASE}/memories/m%2F1`]]);
  expect(inits[0]?.keepalive).toBe(true);
  await done;
});

test("reads out the response of the Turn a second send supersedes", async () => {
  const first = sse([META, delta("a"), DONE]);
  const { client } = clientWith(first, sse([META, DONE]));
  await client.messages.send(ID, { text: "hi" });

  await client.messages.send(ID, { text: "again" });

  // A locked body cannot be asked whether it was read, but an unread one was never disturbed.
  await vi.waitFor(() => expect(first.bodyUsed).toBe(true));
});

const numbered = (id: number, text: string) =>
  `id: ${id}\nevent: delta\ndata: ${JSON.stringify({ text })}\n\n`;
const LIVE_META = `id: 1\n${META}`;

test("copies the SSE id onto its event", async () => {
  const events = await streamed(sse([LIVE_META, numbered(2, "a"), DONE]));

  expect(events.map((e) => e.id)).toEqual([1, 2, undefined]);
});

test("resumes a dropped stream after the last event seen, in the same Turn", async () => {
  const { client, sent } = clientWith(
    sse([LIVE_META, numbered(2, "a")], "break"),
    new TypeError("fetch failed"),
    sse([numbered(3, "b"), DONE]),
  );
  await client.messages.send(ID, { text: "hi" });

  const events = await collect(client.stream(ID));

  expect(events.map((e) => e.id)).toEqual([1, 2, 3, undefined]);
  expect(sent[2]).toMatchObject({ method: "GET", url: `${BASE}/sessions/s1/stream?turnId=t1` });
  expect(sent[2]?.headers.get("Last-Event-ID")).toBe("2");
});

test("gives up as not_found when June holds no log to resume", async () => {
  const { client } = clientWith(
    sse([LIVE_META], "break"),
    json({ error: "no Turn to stream" }, 404),
  );
  await client.messages.send(ID, { text: "hi" });

  await expect(collect(client.stream(ID))).rejects.toMatchObject({ kind: "not_found" });
});

test("sends a message whose response was lost again, under the same key", async () => {
  const { client, sent } = clientWith(new TypeError("fetch failed"), sse([LIVE_META, DONE]));

  await client.messages.send(ID, { text: "hi", idempotencyKey: "k1" });

  expect(sent.map((s) => s.headers.get("Idempotency-Key"))).toEqual(["k1", "k1"]);
  expect((await collect(client.stream(ID))).map((e) => e.type)).toEqual(["meta", "done"]);
});

test("does not send a message without a key twice", async () => {
  const { client, sent } = clientWith(new TypeError("fetch failed"));

  await expect(client.messages.send(ID, { text: "hi" })).rejects.toMatchObject({ kind: "network" });
  expect(sent).toHaveLength(1);
});

const running = () => json({ error: "a request with this Idempotency-Key is still running" }, 409);

test("joins the Turn that is still running under a repeated key", async () => {
  const { client, sent } = clientWith(running(), sse([LIVE_META, DONE]));

  await client.messages.send(ID, { text: "hi", idempotencyKey: "k1" });

  expect((await collect(client.stream(ID))).map((e) => e.type)).toEqual(["meta", "done"]);
  expect(sent[1]).toMatchObject({ method: "GET", url: `${BASE}/sessions/s1/stream` });
  // By the key, so that a newer Turn of the thread is not taken for this one.
  expect(sent[1]?.headers.get("Idempotency-Key")).toBe("k1");
  expect(sent[1]?.headers.has("Last-Event-ID")).toBe(false);
});

test("rejects a key that is taken by a Turn June no longer holds", async () => {
  const { client } = clientWith(running(), json({ error: "no Turn to stream" }, 404));

  await expect(
    client.messages.send(ID, { text: "hi", idempotencyKey: "k1" }),
  ).rejects.toMatchObject({ kind: "not_found" });
});

test("cancels the thread's running Turns", async () => {
  const { client, sent } = clientWith(json({ cancelled: true }));

  await expect(client.cancel(ID)).resolves.toEqual({ cancelled: true });
  expect(sent[0]).toMatchObject({ method: "POST", url: `${BASE}/sessions/s1/cancel` });
});

test("keeps trying to resume for as long as June holds a dropped Turn", async () => {
  vi.useFakeTimers();
  try {
    let droppedAt = 0;
    const { client } = (() => {
      const client = createHttpClient({
        baseUrl: BASE,
        fetch: async (_, init) => {
          if (init?.method === "POST") {
            droppedAt = Date.now();
            return sse([LIVE_META], "break");
          }
          // The line is back just inside the 30 seconds June waits for a reader.
          if (Date.now() - droppedAt < 29_000) throw new TypeError("fetch failed");
          return sse([numbered(2, "a"), DONE]);
        },
      });
      return { client };
    })();
    await client.messages.send(ID, { text: "hi" });

    const events = collect(client.stream(ID));
    await vi.advanceTimersByTimeAsync(60_000);

    expect((await events).map((e) => e.type)).toEqual(["meta", "delta", "done"]);
  } finally {
    vi.useRealTimers();
  }
});

test("joins by its key a Turn whose stream dropped before the first event", async () => {
  const { client, sent } = clientWith(sse([], "break"), sse([LIVE_META, DONE]));
  await client.messages.send(ID, { text: "hi", idempotencyKey: "k1" });

  const events = await collect(client.stream(ID));

  expect(events.map((e) => e.type)).toEqual(["meta", "done"]);
  expect(sent.map((s) => s.method)).toEqual(["POST", "GET"]);
  expect(sent[1]?.headers.get("Idempotency-Key")).toBe("k1");
});

test("stops at done, whatever becomes of the connection after it", async () => {
  const events = await streamed(sse([META, DONE], "break"));

  expect(events.map((e) => e.type)).toEqual(["meta", "done"]);
});

test("posts the answer to an ask, and reads back what June took", async () => {
  const { client, sent } = clientWith(json({ approvalId: "a/1", decision: "denied" }));

  const answered = await client.approvals.decide(approvalIdSchema.parse("a/1"), {
    decision: "deny",
    sessionId: ID,
  });

  expect(answered).toEqual({ approvalId: "a/1", decision: "denied" });
  expect(sent[0]).toMatchObject({ method: "POST", url: `${BASE}/approvals/a%2F1` });
  expect(sent[0]?.headers.get("Content-Type")).toBe("application/json");
  expect(sent[0]?.body).toBe('{"decision":"deny","sessionId":"s1"}');
});

test("attaches to the latest Turn June holds, sent from elsewhere, and resumes it", async () => {
  const numbered = (id: number, frame: string) => `id: ${id}\n${frame}`;
  const { client, sent } = clientWith(sse([numbered(1, META)], "break"), sse([numbered(2, DONE)]));

  const events = await collect(client.attach(ID));

  expect(events.map((event) => event.type)).toEqual(["meta", "done"]);
  expect(sent.map((request) => request.url)).toEqual([
    `${BASE}/sessions/s1/stream`,
    `${BASE}/sessions/s1/stream?turnId=t1`,
  ]);
  expect(sent[1]?.headers.get("Last-Event-ID")).toBe("1");
});
