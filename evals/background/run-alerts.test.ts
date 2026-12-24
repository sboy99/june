import { afterEach, beforeEach, expect, test } from "bun:test";

import { fakeClock } from "@june/core";
import { FakeModelGateway, type FakeStep } from "@june/gateway";
import { JuneDb } from "@june/store";

import { answer, createRunWorker, FIRE_MS, RUN_USAGE, seedSchedule } from "../support/runs.ts";

const USER = "alerted-user";
const RETRY_PAUSE_MS = 10_000;
const MAX_ATTEMPTS = 3;

let db: JuneDb;
beforeEach(() => {
  db = JuneDb.open(":memory:");
});
afterEach(() => db.close());

const alerts = () => db.rows("audit_log").filter((r) => r.action === "run.alerted");
const call = (callId: string, toolName: string, args: Record<string, unknown>): FakeStep => ({
  type: "tool_call",
  callId,
  toolName,
  args,
});

test("a risky Tool call in a Run is denied, alerts once, and the Run ends denied", async () => {
  const gateway = FakeModelGateway.steps([
    [call("c1", "shell", { command: "rm -rf hidden-arg" }), RUN_USAGE],
    [{ type: "delta", text: "could not do it" }, RUN_USAGE],
  ]);
  const clock = fakeClock(FIRE_MS + 1_000);
  const schedule = await seedSchedule(db, USER);
  const env = await createRunWorker({ db, gateway, clock, userId: USER });

  await env.scheduler.tick(clock.ms);
  await env.worker.runner.drain();

  expect(db.rows("tool_calls").map((r) => [r.tool, r.verdict])).toEqual([["shell", "deny"]]);
  expect(db.rows("approvals")).toHaveLength(0);
  expect(db.rows("runs")[0]).toMatchObject({
    status: "denied",
    error: "Denied tool calls: shell x1.",
  });
  expect(alerts()).toHaveLength(1);
  const origin = db
    .rows("messages")
    .filter((m) => m.session_id === schedule.originSessionId)
    .map((m) => String(m.content));
  expect(origin.some((c) => c.includes("shell"))).toBe(true);
  expect(origin.join("\n")).not.toContain("hidden-arg");
});

test("a Run that fails on every attempt produces one alert, not one per retry", async () => {
  const fail = [{ fail: new Error("model down") }] as const;
  const clock = fakeClock(FIRE_MS + 1_000);
  const schedule = await seedSchedule(db, USER);
  const env = await createRunWorker({
    db,
    gateway: FakeModelGateway.steps([fail, fail, fail]),
    clock,
    userId: USER,
  });
  await env.scheduler.tick(clock.ms);

  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
    await env.worker.runner.drain();
    clock.advance(RETRY_PAUSE_MS);
  }

  expect(db.rows("jobs")[0]).toMatchObject({ status: "failed", attempts: MAX_ATTEMPTS });
  expect(db.rows("runs")[0]).toMatchObject({ status: "failed" });
  expect(alerts()).toHaveLength(1);
  expect(db.rows("messages").filter((m) => m.session_id === schedule.originSessionId)).toHaveLength(
    1,
  );
});

test("a failure that a retry recovers from raises no alert", async () => {
  const gateway = FakeModelGateway.steps([[{ fail: new Error("blip") }], ...answer("back")]);
  const clock = fakeClock(FIRE_MS + 1_000);
  await seedSchedule(db, USER);
  const env = await createRunWorker({ db, gateway, clock, userId: USER });
  await env.scheduler.tick(clock.ms);
  await env.worker.runner.drain();
  clock.advance(RETRY_PAUSE_MS);
  await env.worker.runner.drain();

  expect(db.rows("runs")[0]).toMatchObject({ status: "succeeded" });
  expect(alerts()).toHaveLength(0);
});

test("a budget stop alerts once and is not retried", async () => {
  const loopForever = Array.from({ length: 40 }, (_, i) => [
    call(`c${i}`, "files.list", { path: "." }),
    RUN_USAGE,
  ]);
  const clock = fakeClock(FIRE_MS + 1_000);
  await seedSchedule(db, USER);
  const env = await createRunWorker({
    db,
    gateway: FakeModelGateway.steps(loopForever),
    clock,
    userId: USER,
  });
  await env.scheduler.tick(clock.ms);

  await env.worker.runner.drain();

  expect(alerts()).toHaveLength(1);
  expect(db.rows("jobs")[0]).toMatchObject({ status: "done", attempts: 1 });
});
