import { afterEach, beforeEach, expect, test } from "bun:test";

import { errorResponseSchema } from "@june/contracts/errors";
import { forgetAllResponseSchema, memoryListSchema, memorySchema } from "@june/contracts/memory";
import { runListSchema, scheduleListSchema, scheduleSchema } from "@june/contracts/schedules";
import { streamEventSchema } from "@june/contracts/stream";
import {
  createSessionResponseSchema,
  feedbackResponseSchema,
  messagePageSchema,
  threadPageSchema,
} from "@june/contracts/threads";
import { FakeModelGateway, type FakeStep } from "@june/gateway";
import { SystemClock } from "@june/platform";
import { JuneDb } from "@june/store";

import { createEvalApp } from "../../evals/support/eval-app.ts";
import { createInboundDeduper } from "./shared/idempotency.ts";

const USER_ID = "me";
const AT = "2030-01-01T08:00:00.000Z";
const DEDUPE_TTL_MS = 60_000;
const REPLY = [
  { type: "delta", text: "ok" },
  { type: "usage", model: "fake", usage: { inputTokens: 1, outputTokens: 1 } },
] as const;

let db: JuneDb;
beforeEach(() => {
  db = JuneDb.open(":memory:");
});
afterEach(() => db.close());

interface Schema {
  parse(value: unknown): unknown;
}

/** Schemas strip unknown keys, so equality also proves the api sends no field the contract lacks. */
function expectExactly(schema: Schema, body: unknown): void {
  expect(schema.parse(body)).toEqual(body);
}

const json = (method: string, body: unknown, headers: Record<string, string> = {}) => ({
  method,
  headers: { "content-type": "application/json", ...headers },
  body: JSON.stringify(body),
});

/** The SSE frames of a reply, flattened the way a client feeds them to `streamEventSchema`. */
const events = (sse: string): Array<Record<string, unknown>> =>
  [...sse.matchAll(/event: (.+)\ndata: (.+)/g)].map(([, type, data]) => ({
    type,
    ...(JSON.parse(data!) as Record<string, unknown>),
  }));

async function setup(script: readonly (readonly FakeStep[])[] = [REPLY, REPLY]) {
  const evalApp = await createEvalApp({
    db,
    userId: USER_ID,
    gateway: FakeModelGateway.steps(script),
    inbound: { deduper: createInboundDeduper(db, new SystemClock(), DEDUPE_TTL_MS) },
  });
  const created = await evalApp.app.request("/sessions", { method: "POST" });
  const createdBody = (await created.json()) as { sessionId: string };
  return { ...evalApp, createdBody, sessionId: createdBody.sessionId };
}

test("a Session, its live and replayed streams and its Feedback match the contracts", async () => {
  const { app, createdBody, sessionId } = await setup();
  const send = () =>
    app.request(
      `/sessions/${sessionId}/messages`,
      json("POST", { content: "hello" }, { "idempotency-key": "k1" }),
    );

  const live = events(await (await send()).text());
  const replayed = events(await (await send()).text());
  const feedback = await app.request(
    "/feedback",
    json("POST", { sessionId, turnId: live[0]?.turnId, kind: "thumbs_up" }),
  );

  expectExactly(createSessionResponseSchema, createdBody);
  const replyEvents = live.filter((e) => e.type !== "trace_step");
  expect(replyEvents.map((e) => e.type)).toEqual(["meta", "delta", "done"]);
  expect(replayed.map((e) => e.type)).toEqual(["meta", "delta", "done"]);
  for (const event of [...live, ...replayed]) expectExactly(streamEventSchema, event);
  expectExactly(feedbackResponseSchema, await feedback.json());
});

test("the Session list and a Turn's stored messages and calls match the contracts", async () => {
  const call = {
    type: "tool_call",
    callId: "c1",
    toolName: "files.list",
    args: { path: "." },
  } as const;
  const { app, sessionId } = await setup([[call, REPLY[1]], REPLY]);
  const sent = await app.request(
    `/sessions/${sessionId}/messages`,
    json("POST", { content: "list the files" }),
  );
  await sent.text();

  const list = await (await app.request("/sessions")).json();
  const page = (await (await app.request(`/sessions/${sessionId}/messages`)).json()) as {
    items: Array<{ role: string; toolCalls: Array<{ tool: string }> }>;
  };

  expectExactly(threadPageSchema, list);
  expectExactly(messagePageSchema, page);
  expect(page.items.map((m) => [m.role, m.toolCalls.map((c) => c.tool)])).toEqual([
    ["assistant", ["files.list"]],
    ["user", []],
  ]);
});

test("malformed attachments are ignored, not rejected", async () => {
  const { app, sessionId } = await setup();

  const res = await app.request(
    `/sessions/${sessionId}/messages`,
    json("POST", { content: "hello", attachments: "nonsense" }),
  );

  expect(res.status).toBe(200);
  await res.text();
});

test("Schedule, Run and Memory bodies match the contracts", async () => {
  const { app, sessionId, schedules, runs } = await setup();
  await schedules.insert({
    id: "a",
    userId: USER_ID,
    name: "P",
    cron: "0 9 * * *",
    timezone: "Europe/Berlin",
    prompt: "p",
    originSessionId: sessionId,
    status: "active",
    nextRunAt: AT,
    createdAt: AT,
  });
  await runs.insert({
    id: "r1",
    userId: USER_ID,
    scheduleId: "a",
    sessionId,
    fireTime: AT,
    status: "succeeded",
    error: null,
    startedAt: AT,
    finishedAt: AT,
  });

  const list = await (await app.request("/schedules")).json();
  const patched = await (
    await app.request("/schedules/a", json("PATCH", { status: "paused" }))
  ).json();
  const runList = await (await app.request("/runs")).json();
  const taught = await (
    await app.request("/memories", json("POST", { kind: "semantic", content: "tea: green" }))
  ).json();
  const memories = await (await app.request("/memories")).json();
  const forgotten = await (await app.request("/memories", { method: "DELETE" })).json();

  expect(list).toHaveLength(1);
  expectExactly(scheduleListSchema, list);
  expectExactly(scheduleSchema, patched);
  expect(runList).toHaveLength(1);
  expectExactly(runListSchema, runList);
  expectExactly(memorySchema, taught);
  expectExactly(memoryListSchema, memories);
  expectExactly(forgetAllResponseSchema, forgotten);
});

test("an error body matches the contract", async () => {
  const { app, sessionId } = await setup();

  const res = await app.request(
    "/approvals/nope",
    json("POST", { decision: "approve", sessionId }),
  );

  expect(res.status).toBe(404);
  expectExactly(errorResponseSchema, await res.json());
});
