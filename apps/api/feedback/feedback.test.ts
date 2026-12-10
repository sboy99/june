import { afterEach, beforeEach, expect, test } from "bun:test";

import { FakeModelGateway } from "@june/gateway";
import { JuneDb } from "@june/store";

import { createEvalApp } from "../../../evals/support/eval-app.ts";

const USER_ID = "me";
const REPLY = [
  { type: "delta", text: "ok" },
  { type: "usage", model: "fake", usage: { inputTokens: 1, outputTokens: 1 } },
] as const;

let db: JuneDb;
beforeEach(() => {
  db = JuneDb.open(":memory:");
});
afterEach(() => db.close());

async function setup() {
  const evalApp = await createEvalApp({
    db,
    userId: USER_ID,
    gateway: FakeModelGateway.steps([REPLY]),
  });
  const created = await evalApp.app.request("/sessions", { method: "POST" });
  const { sessionId } = (await created.json()) as { sessionId: string };
  const res = await evalApp.app.request(`/sessions/${sessionId}/messages`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ content: "hello" }),
  });
  const turnId = /"turnId":"([^"]+)"/.exec(await res.text())?.[1] ?? "";
  const post = (body: unknown) =>
    evalApp.app.request("/feedback", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  return { ...evalApp, sessionId, turnId, post };
}

test("POST /feedback stores thumbs against the caller's Turn", async () => {
  const { post, sessionId, turnId, feedback } = await setup();

  const res = await post({ sessionId, turnId, kind: "thumbs_down" });

  expect(res.status).toBe(201);
  const stored = await feedback.listByTurn(USER_ID, turnId);
  expect(stored.map((f) => f.kind)).toEqual(["thumbs_down"]);
});

test("POST /feedback answers 404 for another user's Turn and unknown ids, storing nothing", async () => {
  const { post, sessionId, turnId, feedback, sessions } = await setup();
  const theirs = await sessions.create("other", "api");
  const theirTurn = await sessions.appendUser("other", theirs.id, {
    content: "x",
    redactions: [],
    traceId: "t",
  });

  const foreignSession = await post({
    sessionId: theirs.id,
    turnId: theirTurn.id,
    kind: "thumbs_up",
  });
  const foreignTurn = await post({ sessionId, turnId: theirTurn.id, kind: "thumbs_up" });
  const unknown = await post({ sessionId, turnId: "nope", kind: "thumbs_up" });

  expect([foreignSession.status, foreignTurn.status, unknown.status]).toEqual([404, 404, 404]);
  expect(await feedback.listByTurn("other", theirTurn.id)).toEqual([]);
  expect(await feedback.listByTurn(USER_ID, turnId)).toEqual([]);
});

test("POST /feedback rejects a bad body with 400", async () => {
  const { post, sessionId, turnId } = await setup();

  const badKind = await post({ sessionId, turnId, kind: "correction" });
  const missing = await post({ kind: "thumbs_up" });

  expect(badKind.status).toBe(400);
  expect(missing.status).toBe(400);
});
