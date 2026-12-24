import { afterEach, beforeEach, expect, test } from "bun:test";

import { defaultUserPolicy } from "@june/config";
import type { ITool } from "@june/core";
import { FakeModelGateway, type FakeStep } from "@june/gateway";
import { SystemClock } from "@june/platform";
import { JuneDb } from "@june/store";

import { createEvalApp } from "../../../evals/support/eval-app.ts";
import { createInboundDeduper } from "../shared/idempotency.ts";
import type { TurnTiming } from "./index.ts";

const TEST_BUDGETS = {
  maxSteps: 4,
  maxTokens: 100_000,
  maxCostUsd: 1,
  maxWallMs: 30_000,
  approvalTimeoutMs: 30_000,
};

let db: JuneDb;
beforeEach(() => {
  db = JuneDb.open(":memory:");
});
afterEach(() => db.close());

const usage: FakeStep = { type: "usage", model: "m", usage: { inputTokens: 1, outputTokens: 1 } };
const delta = (text: string): FakeStep => ({ type: "delta", text });

/** A reply that pauses long enough to be cancelled or dropped after its first word. */
const slowReply: readonly FakeStep[] = [delta("one "), { delayMs: 150 }, delta("two"), usage];

async function setup(script: readonly FakeStep[], turnTiming?: TurnTiming) {
  const gateway = FakeModelGateway.steps([script]);
  const { app } = await createEvalApp({
    db,
    userId: "me",
    gateway,
    guards: "none",
    inbound: { deduper: createInboundDeduper(db, new SystemClock(), 60_000) },
    ...(turnTiming ? { turnTiming } : {}),
  });
  const created = await app.request("/sessions", { method: "POST" });
  const { sessionId } = (await created.json()) as { sessionId: string };
  const send = (headers: Record<string, string> = {}) =>
    app.request(`/sessions/${sessionId}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify({ content: "hi" }),
    });
  const cancel = () => app.request(`/sessions/${sessionId}/cancel`, { method: "POST" });
  const resume = (lastEventId?: number, query = "") =>
    app.request(`/sessions/${sessionId}/stream${query}`, {
      headers: lastEventId === undefined ? {} : { "last-event-id": String(lastEventId) },
    });
  const replies = () => db.rows("messages").filter((row) => row.role === "assistant");
  return { app, gateway, sessionId, send, cancel, resume, replies };
}

interface Frame {
  readonly id: number | undefined;
  readonly event: string;
  readonly data: Record<string, unknown>;
}

const parse = (text: string): Frame[] =>
  text
    .split("\n\n")
    .filter((block) => block.includes("data: "))
    .map((block) => {
      const field = (name: string) =>
        block
          .split("\n")
          .find((line) => line.startsWith(`${name}: `))
          ?.slice(name.length + 2);
      const id = field("id");
      return {
        id: id === undefined ? undefined : Number(id),
        event: field("event")!,
        data: JSON.parse(field("data")!) as Record<string, unknown>,
      };
    });

/** Reads the response until `marker` shows up; `rest` then reads to the end. */
async function readUntil(response: Response, marker: string) {
  const reader = response.body!.getReader();
  const decoder = new TextDecoder();
  let seen = "";
  const pull = async (): Promise<boolean> => {
    const { done, value } = await reader.read();
    if (value) seen += decoder.decode(value, { stream: true });
    return !done;
  };
  while (!seen.includes(marker)) if (!(await pull())) break;
  return {
    seen: () => seen,
    drop: () => reader.cancel(),
    rest: async () => {
      while (await pull());
      return seen;
    },
  };
}

/** 1, 2, 3 and so on, one per frame. */
const counted = (frames: readonly Frame[]) => frames.map((_, index) => index + 1);

const textOf = (frames: readonly Frame[]) =>
  frames.map((frame) => (frame.event === "delta" ? (frame.data.text as string) : "")).join("");

test("cancel ends the Turn with a cancelled done and stores the partial reply", async () => {
  const { send, cancel, gateway, replies } = await setup(slowReply);
  const stream = await readUntil(await send(), "event: delta");

  const answer = await cancel();
  const frames = parse(await stream.rest());

  expect(await answer.json()).toEqual({ cancelled: true });
  expect(frames.at(-1)).toMatchObject({
    event: "done",
    data: { partial: true, stopReason: "cancelled" },
  });
  expect(gateway.calls[0]!.request.signal?.aborted).toBe(true);
  expect(replies()).toMatchObject([{ content: "one ", partial: 1 }]);
});

test("cancel is not a model failure when the provider throws as its request is aborted", async () => {
  const interrupted = new Error("Model provider stream was interrupted");
  const { send, cancel, replies } = await setup([
    delta("one "),
    { delayMs: 150 },
    { fail: interrupted },
  ]);
  const stream = await readUntil(await send(), "event: delta");

  await cancel();
  const frames = parse(await stream.rest());

  expect(frames.at(-1)).toMatchObject({
    event: "done",
    data: { partial: true, stopReason: "cancelled" },
  });
  expect(replies()).toMatchObject([{ content: "one ", partial: 1 }]);
});

test("a live Turn's events carry ids that count from 1", async () => {
  const { send } = await setup([delta("a"), delta("b"), usage]);

  const frames = parse(await (await send()).text());

  expect(frames.map((frame) => frame.id)).toEqual(counted(frames));
  const reply = frames.filter((frame) => frame.event !== "trace_step");
  expect(reply.map((frame) => frame.event)).toEqual(["meta", "delta", "delta", "done"]);
});

test("a dropped stream resumes after Last-Event-ID, with no event repeated or lost", async () => {
  const { send, resume, replies } = await setup(slowReply);
  const stream = await readUntil(await send(), "event: delta");
  const seen = parse(stream.seen());
  await stream.drop();

  const rest = parse(await (await resume(seen.at(-1)!.id)).text());

  expect(textOf(seen) + textOf(rest)).toBe("one two");
  const all = [...seen, ...rest];
  expect(all.map((frame) => frame.id)).toEqual(counted(all));
  expect(replies()).toMatchObject([{ content: "one two", partial: 0 }]);
});

test("a finished Turn can still be read, whole or from an id, by its turnId", async () => {
  const { send, resume } = await setup([delta("a"), usage]);
  const first = parse(await (await send()).text());
  const turnId = first[0]!.data.turnId as string;
  await (await send()).text();

  const again = parse(await (await resume(undefined, `?turnId=${turnId}`)).text());

  expect(again).toEqual(first);
});

test("there is nothing to resume for an unknown Turn, and a bad Last-Event-ID is refused", async () => {
  const { app, send, resume, sessionId } = await setup([delta("a"), usage]);

  const before = await resume();
  await (await send()).text();
  const unknownTurn = await resume(0, "?turnId=nope");
  const badId = await app.request(`/sessions/${sessionId}/stream`, {
    headers: { "last-event-id": "x" },
  });

  expect([before.status, unknownTurn.status, badId.status]).toEqual([404, 404, 400]);
});

test("a finished Turn's log is dropped after the retention time", async () => {
  const { send, resume } = await setup([delta("a"), usage], {
    disconnectGraceMs: 1_000,
    retentionMs: 10,
  });
  await (await send()).text();
  await Bun.sleep(40);

  expect((await resume()).status).toBe(404);
});

test("a Turn nobody comes back for is cancelled after the grace period", async () => {
  const { send, gateway, replies } = await setup(slowReply, {
    disconnectGraceMs: 30,
    retentionMs: 1_000,
  });
  const stream = await readUntil(await send(), "event: delta");

  await stream.drop();
  const abortedAtOnce = gateway.calls[0]!.request.signal?.aborted;
  await Bun.sleep(250);

  expect(abortedAtOnce).toBe(false);
  expect(gateway.calls[0]!.request.signal?.aborted).toBe(true);
  expect(replies()).toMatchObject([{ content: "one ", partial: 1 }]);
});

test("a reader that comes back within the grace period keeps the Turn running", async () => {
  const { send, resume, replies } = await setup(slowReply, {
    disconnectGraceMs: 60,
    retentionMs: 1_000,
  });
  const stream = await readUntil(await send(), "event: delta");
  await stream.drop();

  await (await resume(2)).text();

  expect(replies()).toMatchObject([{ content: "one two", partial: 0 }]);
});

test("cancel with no running Turn says so", async () => {
  const { send, cancel } = await setup([delta("a"), usage]);
  await (await send()).text();

  expect(await (await cancel()).json()).toEqual({ cancelled: false });
});

test("a cancel that arrives before the stream starts still cancels the Turn", async () => {
  const { send, cancel, replies } = await setup(slowReply);

  const sent = send();
  await Bun.sleep(0);
  const answer = await cancel();
  const frames = parse(await (await sent).text());

  expect(await answer.json()).toEqual({ cancelled: true });
  expect(frames.at(-1)).toMatchObject({ event: "done", data: { stopReason: "cancelled" } });
  expect(replies()).toMatchObject([{ partial: 1 }]);
});

test("a repeated key while the dropped Turn still runs is refused, then replayed once cancelled", async () => {
  const { send, cancel, resume } = await setup(slowReply);
  const key = { "idempotency-key": "k1" };
  const stream = await readUntil(await send(key), "event: delta");
  await stream.drop();

  const whileRunning = await send(key);
  await cancel();
  await (await resume()).text();
  const after = parse(await (await send(key)).text());

  expect(whileRunning.status).toBe(409);
  expect(after.at(-1)).toMatchObject({ data: { replayed: true, partial: true } });
});

test("a tool already running when the Turn is cancelled has its outcome sent and stored", async () => {
  const slowTool: ITool = {
    name: "slow.run",
    description: "Takes a while and ignores the abort signal.",
    risk: "low",
    toolset: "slow",
    parameters: { type: "object" },
    execute: async () => {
      await Bun.sleep(100);
      return { ok: true, output: "ran anyway" };
    },
  };
  const base = defaultUserPolicy(TEST_BUDGETS);
  const { app } = await createEvalApp({
    db,
    userId: "me",
    gateway: FakeModelGateway.steps([
      [{ type: "tool_call", callId: "c1", toolName: "slow.run", args: {} }, usage],
    ]),
    guards: "none",
    extraTools: [slowTool],
    policy: { ...base, grant: [{ tool: "slow.run", verdict: "allow" }, ...base.grant] },
  });
  const created = await app.request("/sessions", { method: "POST" });
  const { sessionId } = (await created.json()) as { sessionId: string };
  const response = await app.request(`/sessions/${sessionId}/messages`, {
    method: "POST",
    body: JSON.stringify({ content: "go" }),
  });
  const stream = await readUntil(response, "event: tool_call");

  await app.request(`/sessions/${sessionId}/cancel`, { method: "POST" });
  const frames = parse(await stream.rest());

  const reply = frames.filter((frame) => frame.event !== "trace_step");
  expect(reply.map((frame) => frame.event)).toEqual(["meta", "tool_call", "tool_result", "done"]);
  expect(db.rows("tool_calls")).toMatchObject([{ tool: "slow.run", ok: 1 }]);
});

test("the stream of an Idempotency-Key is its own Turn, not a later one", async () => {
  const { app, send, sessionId } = await setup([delta("a"), usage]);
  const streamOf = (key: string) =>
    app.request(`/sessions/${sessionId}/stream`, { headers: { "idempotency-key": key } });
  const first = parse(await (await send({ "idempotency-key": "k1" })).text());
  await (await send({ "idempotency-key": "k2" })).text();

  const joined = parse(await (await streamOf("k1")).text());

  expect(joined).toEqual(first);
  expect((await streamOf("nope")).status).toBe(404);
});

test("the replay of a Turn that stored no reply ends with a partial done", async () => {
  const { send, cancel } = await setup([{ delayMs: 150 }, delta("late"), usage]);
  const key = { "idempotency-key": "k1" };
  const stream = await readUntil(await send(key), "event: meta");
  await cancel();
  await stream.rest();

  const replay = parse(await (await send(key)).text());

  expect(replay.map((frame) => frame.event)).toEqual(["meta", "done"]);
  expect(replay.at(-1)).toMatchObject({ data: { replayed: true, partial: true } });
});
