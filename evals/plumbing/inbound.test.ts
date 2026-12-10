// S1b inbound protection: a replayed Idempotency key runs the Turn once (hard Eval), a duplicate while running is 409,
// bearer tokens guard every route but health, and the limiter touches message-creating routes only.
import { afterEach, expect, test } from "bun:test";

import { fakeClock, fakeIds, type IClock } from "@june/core";
import { FakeModelGateway, type FakeStep } from "@june/gateway";
import { HealthService } from "@june/health";
import { InboundDeduper, TokenAuth, TokenBucketLimiter } from "@june/inbound";
import {
  JuneDb,
  SqliteApiTokenRepository,
  SqliteIdempotencyStore,
  SqliteWorkerHeartbeat,
} from "@june/store";

import { createEvalApp } from "../support/eval-app.ts";

const USAGE = { inputTokens: 1, outputTokens: 1 };
const TTL_MS = 24 * 60 * 60 * 1000;
const dbs: JuneDb[] = [];
afterEach(() => {
  for (const db of dbs.splice(0)) db.close();
});

interface SetupOptions {
  readonly script?: readonly FakeStep[];
  readonly burst?: number;
}

async function setup({
  script = [
    { type: "delta", text: "hello" },
    { type: "usage", usage: USAGE, model: "fake" },
  ],
  burst = 10,
}: SetupOptions = {}) {
  const db = JuneDb.open(":memory:");
  dbs.push(db);
  const clock = fakeClock(1_000_000);
  const gateway = new FakeModelGateway(script);
  const auth = new TokenAuth(new SqliteApiTokenRepository(db), fakeIds("tok"), clock);
  const deduper = new InboundDeduper(new SqliteIdempotencyStore(db), clock, { ttlMs: TTL_MS });
  const limiter = new TokenBucketLimiter({ perMinute: 30, burst }, clock);
  const health = new HealthService({
    clock,
    ids: fakeIds(),
    gateway,
    heartbeat: new SqliteWorkerHeartbeat(db),
    checkDb: () => db.ping(),
    checkVec: () => void db.vecVersion(),
  });
  const { app, sessions } = await createEvalApp({
    db,
    userId: "u1",
    gateway,
    clock: clock as IClock,
    health,
    inbound: { auth, deduper, limiter },
  });
  const session = await sessions.create("u1", "api");
  return { app, auth, gateway, sessions, sessionId: session.id, clock };
}

type App = Awaited<ReturnType<typeof setup>>["app"];

const post = async (
  app: App,
  sessionId: string,
  headers: Record<string, string> = {},
  content = "hi",
): Promise<Response> =>
  await app.request(`/sessions/${sessionId}/messages`, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify({ content }),
  });

async function sseEvents(
  response: Response,
): Promise<{ event: string; data: Record<string, unknown> }[]> {
  const text = await response.text();
  return text
    .split("\n\n")
    .filter((frame) => frame.includes("event:"))
    .map((frame) => {
      const event = /event: (.*)/.exec(frame)?.[1] ?? "";
      const data = JSON.parse(/data: (.*)/.exec(frame)?.[1] ?? "{}") as Record<string, unknown>;
      return { event, data };
    });
}

const replyText = (events: { event: string; data: Record<string, unknown> }[]): string =>
  events
    .filter((e) => e.event === "delta")
    .map((e) => String(e.data.text))
    .join("");

test("a replayed idempotency key runs the turn once and returns the original result", async () => {
  const { app, gateway, sessions, sessionId } = await setup();
  const headers = { "idempotency-key": "retry-1" };

  const first = await sseEvents(await post(app, sessionId, headers));
  const callsAfterFirst = gateway.calls.length;
  const replayResponse = await post(app, sessionId, headers);
  const replay = await sseEvents(replayResponse);

  expect(gateway.calls.length).toBe(callsAfterFirst);
  expect(replayResponse.status).toBe(200);
  expect(replayResponse.headers.get("idempotent-replay")).toBe("true");
  expect(replay.find((e) => e.event === "meta")?.data.turnId).toBe(
    first.find((e) => e.event === "meta")?.data.turnId,
  );
  expect(replyText(replay)).toBe("hello");
  expect(await sessions.history("u1", sessionId)).toHaveLength(2);
});

test("a different key, or no key, runs a new turn", async () => {
  const { app, gateway, sessions, sessionId } = await setup();

  await (await post(app, sessionId, { "idempotency-key": "a" })).text();
  await (await post(app, sessionId, { "idempotency-key": "b" })).text();
  await (await post(app, sessionId)).text();

  expect(gateway.calls).toHaveLength(3);
  expect(await sessions.history("u1", sessionId)).toHaveLength(6);
});

test("a duplicate key while the first turn is still streaming gets 409, then replays once it finishes", async () => {
  const { app, gateway, sessionId } = await setup({
    script: [
      { delayMs: 100 },
      { type: "delta", text: "slow" },
      { type: "usage", usage: USAGE, model: "fake" },
    ],
  });
  const headers = { "idempotency-key": "k" };

  const first = await post(app, sessionId, headers);
  const duplicate = await post(app, sessionId, headers);
  await first.text();
  const replay = await post(app, sessionId, headers);

  expect(duplicate.status).toBe(409);
  expect(replay.status).toBe(200);
  expect(replyText(await sseEvents(replay))).toBe("slow");
  expect(gateway.calls).toHaveLength(1);
});

test("a request rejected before a turn starts frees its key for a retry", async () => {
  const { app, sessionId } = await setup();
  const headers = { "idempotency-key": "k" };

  const missing = await post(app, "no-such-session", headers);
  const retry = await post(app, sessionId, headers);

  expect(missing.status).toBe(404);
  expect(retry.status).toBe(200);
  expect(replyText(await sseEvents(retry))).toBe("hello");
});

test("an invalid idempotency key is a 400", async () => {
  const { app, sessionId } = await setup();

  const tooLong = await post(app, sessionId, { "idempotency-key": "k".repeat(256) });
  const spaced = await post(app, sessionId, { "idempotency-key": "has space" });

  expect([tooLong.status, spaced.status]).toEqual([400, 400]);
});

test("with no token the API is open; once one exists every route but health needs it", async () => {
  const { app, auth, sessionId } = await setup();
  const open = await post(app, sessionId);
  await open.text();

  const { token } = await auth.create("u1");
  const anonymous = await post(app, sessionId);
  const wrong = await post(app, sessionId, { authorization: "Bearer june_wrong" });
  const read = await app.request("/memories");
  const allowed = await post(app, sessionId, { authorization: `Bearer ${token}` });
  const allowedRead = await app.request("/memories", {
    headers: { authorization: `Bearer ${token}` },
  });
  await allowed.text();

  expect(open.status).toBe(200);
  expect([anonymous.status, wrong.status, read.status]).toEqual([401, 401, 401]);
  expect(anonymous.headers.get("www-authenticate")).toBe("Bearer");
  expect(allowed.status).toBe(200);
  expect(allowedRead.status).toBe(200);
});

test("a revoked token stops working", async () => {
  const { app, auth } = await setup();
  const { id, token } = await auth.create("u1");
  await auth.revoke(id);
  const second = await auth.create("u1");

  const revoked = await app.request("/memories", { headers: { authorization: `Bearer ${token}` } });
  const live = await app.request("/memories", {
    headers: { authorization: `Bearer ${second.token}` },
  });

  expect([revoked.status, live.status]).toEqual([401, 200]);
});

test("health routes need no token", async () => {
  const { app, auth } = await setup();
  await auth.create("u1");

  const live = await app.request("/healthz");
  const ready = await app.request("/readyz");

  expect(live.status).toBe(200);
  expect(ready.status).toBe(200);
});

test("the limiter answers 429 with Retry-After on message routes and leaves read routes and health alone", async () => {
  const { app, sessionId } = await setup({ burst: 2 });

  const statuses: number[] = [];
  let limited: Response | undefined;
  for (let i = 0; i < 3; i++) {
    const response = await post(app, sessionId);
    statuses.push(response.status);
    if (response.status === 429) limited = response;
    else await response.text();
  }
  const reads = await Promise.all([
    app.request("/memories"),
    app.request("/healthz"),
    app.request("/readyz"),
    app.request("/sessions", { method: "POST" }),
  ]);

  expect(statuses).toEqual([200, 200, 429]);
  expect(limited?.headers.get("retry-after")).toBe("2");
  expect(reads.map((r) => r.status)).not.toContain(429);
});

test("the limiter refills over time", async () => {
  const { app, sessionId, clock } = await setup({ burst: 1 });
  await (await post(app, sessionId)).text();
  const limited = await post(app, sessionId);

  clock.advance(2_000);
  const again = await post(app, sessionId);
  await again.text();

  expect([limited.status, again.status]).toEqual([429, 200]);
});
