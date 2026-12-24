import { afterEach, beforeEach, expect, test } from "bun:test";

import { FakeModelGateway } from "@june/gateway";
import { TokenAuth } from "@june/inbound";
import { SystemClock, UlidGenerator } from "@june/platform";
import { JuneDb, SqliteApiTokenRepository } from "@june/store";

import { createEvalApp } from "../../../evals/support/eval-app.ts";
import type { EventTiming } from "./index.ts";

const AT = "2026-01-01T00:00:00.000Z";
const FAST: EventTiming = { pollMs: 5, maxStreamMs: 30_000 };

let db: JuneDb;
beforeEach(() => {
  db = JuneDb.open(":memory:");
});
afterEach(() => db.close());

async function setup({
  timing = FAST,
  closing,
  maxStreams,
}: { timing?: EventTiming; closing?: AbortSignal; maxStreams?: number } = {}) {
  const { app } = await createEvalApp({
    db,
    userId: "me",
    gateway: FakeModelGateway.steps([]),
    events: {
      eventTiming: timing,
      ...(closing ? { closing } : {}),
      ...(maxStreams ? { maxStreams } : {}),
    },
  });
  return app;
}

const remember = (userId: string) =>
  db.run(
    "INSERT INTO memories(id, user_id, kind, content, importance, confidence, provenance, created_at) VALUES (?, ?, 'semantic', 'x', 1, 1, '{}', ?)",
    crypto.randomUUID(),
    userId,
    AT,
  );

/** The stream's frames one at a time, heartbeats skipped. */
function frames(response: Response) {
  const reader = response.body!.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  const next = async (): Promise<{ event: string; data: unknown } | null> => {
    for (;;) {
      const end = buffer.indexOf("\n\n");
      if (end >= 0) {
        const block = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        const field = (name: string) =>
          block
            .split("\n")
            .find((line) => line.startsWith(`${name}: `))
            ?.slice(name.length + 2);
        const data = field("data");
        if (data !== undefined) return { event: field("event")!, data: JSON.parse(data) };
        continue;
      }
      const { done, value } = await reader.read();
      if (done) return null;
      buffer += decoder.decode(value, { stream: true });
    }
  };
  return { next, close: () => reader.cancel() };
}

test("starts with ready, then sends the user's changes made after it, and no one else's", async () => {
  const app = await setup();
  remember("me");

  const response = await app.request("/events");
  const stream = frames(response);

  expect(response.headers.get("content-type")).toContain("text/event-stream");
  expect(await stream.next()).toEqual({ event: "ready", data: { type: "ready" } });

  remember("you");
  db.run(
    "INSERT INTO sessions(id, user_id, channel, created_at) VALUES ('s1', 'me', 'api', ?)",
    AT,
  );
  db.run(
    "INSERT INTO messages(id, session_id, user_id, role, kind, content, redactions, trace_id, created_at) VALUES ('m1', 's1', 'me', 'assistant', 'warn', 'x', '[]', 't', ?)",
    AT,
  );

  expect(await stream.next()).toEqual({
    event: "warn",
    data: { type: "warn", sessionId: "s1", messageId: "m1", kind: "warn" },
  });
  await stream.close();
});

test("ends a stream at the end of its lifetime, so a revoked token is checked again", async () => {
  const app = await setup({ timing: { pollMs: 5, maxStreamMs: 30 } });
  const stream = frames(await app.request("/events"));

  expect((await stream.next())?.event).toBe("ready");
  expect(await stream.next()).toBeNull();
});

test("refuses a stream past the cap as unavailable, and takes it once one has gone", async () => {
  const app = await setup({ maxStreams: 2 });
  const first = frames(await app.request("/events"));
  const second = frames(await app.request("/events"));
  await first.next();
  await second.next();

  const refused = await app.request("/events");
  expect(refused.status).toBe(503);
  expect(await refused.json()).toEqual({ error: "too many event streams" });

  await first.close();
  await Bun.sleep(50);
  const again = await app.request("/events");
  expect(again.status).toBe(200);
  await again.body!.cancel();
  await second.close();
});

test("ends open streams when the API is shutting down", async () => {
  const closing = new AbortController();
  const app = await setup({ closing: closing.signal });
  const stream = frames(await app.request("/events"));
  await stream.next();

  closing.abort();

  expect(await stream.next()).toBeNull();
});

test("needs the bearer token once one exists", async () => {
  const clock = new SystemClock();
  const auth = new TokenAuth(new SqliteApiTokenRepository(db), new UlidGenerator(clock), clock);
  const { token } = await auth.create("me");
  const { app } = await createEvalApp({
    db,
    userId: "me",
    gateway: FakeModelGateway.steps([]),
    inbound: { auth },
    events: { eventTiming: FAST },
  });

  expect((await app.request("/events")).status).toBe(401);
  const allowed = await app.request("/events", { headers: { authorization: `Bearer ${token}` } });
  expect(allowed.status).toBe(200);
  await allowed.body!.cancel();
});
