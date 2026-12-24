import { afterEach, beforeEach, expect, test } from "bun:test";

import { FakeModelGateway } from "@june/gateway";
import { TokenAuth } from "@june/inbound";
import { SystemClock, UlidGenerator } from "@june/platform";
import { JuneDb, SqliteApiTokenRepository } from "@june/store";

import { createEvalApp } from "../../evals/support/eval-app.ts";

const WEB = "http://localhost:5173";
const REPLY = [{ type: "delta", text: "ok" }] as const;

let db: JuneDb;
beforeEach(() => {
  db = JuneDb.open(":memory:");
});
afterEach(() => db.close());

async function setup() {
  const clock = new SystemClock();
  const auth = new TokenAuth(new SqliteApiTokenRepository(db), new UlidGenerator(clock), clock);
  const { app } = await createEvalApp({
    db,
    userId: "me",
    gateway: FakeModelGateway.steps([REPLY]),
    inbound: { auth, webOrigin: WEB },
  });
  const { token } = await auth.create("me");
  return { app, headers: { origin: WEB, authorization: `Bearer ${token}` } };
}

test("a preflight from the web app's origin is answered without a token", async () => {
  const { app } = await setup();

  const response = await app.request("/sessions/s1/messages", {
    method: "OPTIONS",
    headers: {
      origin: WEB,
      "access-control-request-method": "POST",
      "access-control-request-headers": "authorization,content-type,idempotency-key,last-event-id",
    },
  });

  expect(response.status).toBe(204);
  expect(response.headers.get("access-control-allow-origin")).toBe(WEB);
  expect(response.headers.get("access-control-allow-headers")).toBe(
    "Authorization,Content-Type,Idempotency-Key,Last-Event-ID",
  );
});

test("a preflight allows the edit and the forget of a Memory", async () => {
  const { app } = await setup();

  for (const method of ["PUT", "DELETE"]) {
    const response = await app.request("/memories/m1", {
      method: "OPTIONS",
      headers: { origin: WEB, "access-control-request-method": method },
    });

    expect(response.headers.get("access-control-allow-methods")?.split(",")).toContain(method);
  }
});

test("the web app can read a refusal, a JSON reply and a stream", async () => {
  const { app, headers } = await setup();

  const refused = await app.request("/sessions", { headers: { origin: WEB } });
  const created = await app.request("/sessions", { method: "POST", headers });
  const { sessionId } = (await created.json()) as { sessionId: string };
  const stream = await app.request(`/sessions/${sessionId}/messages`, {
    method: "POST",
    headers: { ...headers, "content-type": "application/json" },
    body: JSON.stringify({ content: "hi" }),
  });
  await stream.text();

  expect(refused.status).toBe(401);
  for (const response of [refused, created, stream]) {
    expect(response.headers.get("access-control-allow-origin")).toBe(WEB);
    expect(response.headers.get("access-control-expose-headers")).toBe(
      "Retry-After,Idempotent-Replay",
    );
  }
});

test("another origin is not allowed", async () => {
  const { app, headers } = await setup();

  const response = await app.request("/sessions", {
    headers: { ...headers, origin: "http://evil.test" },
  });

  expect(response.headers.get("access-control-allow-origin")).toBeNull();
});
