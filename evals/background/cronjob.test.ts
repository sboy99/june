import { afterEach, beforeEach, expect, test } from "bun:test";

import { DEFAULT_USER_RULES, defaultUserPolicy } from "@june/config";
import { MAX_ACTIVE_SCHEDULES, MIN_INTERVAL_MINUTES } from "@june/contracts/schedules";
import { fakeClock } from "@june/core";
import type { Budgets, Policy } from "@june/core";
import { FakeModelGateway, type FakeStep } from "@june/gateway";
import { JuneDb } from "@june/store";

import { createEvalApp } from "../support/eval-app.ts";
import { createRunWorker, FIRE_MS, RUN_USAGE, seedSchedule } from "../support/runs.ts";

const USER = "planner";
const BUDGETS: Budgets = {
  maxSteps: 12,
  maxTokens: 60_000,
  maxCostUsd: 0.5,
  maxWallMs: 120_000,
  approvalTimeoutMs: 300_000,
};
/** The user Policy with `cronjob` allowed, so a Turn reaches the tool without an Approval round trip. */
const ALLOW_CRONJOB: Policy = {
  ...defaultUserPolicy(BUDGETS),
  grant: DEFAULT_USER_RULES.map((rule) =>
    rule.tool === "cronjob" ? { ...rule, verdict: "allow" as const } : rule,
  ),
};
const call = (callId: string, toolName: string, args: Record<string, unknown>): FakeStep => ({
  type: "tool_call",
  callId,
  toolName,
  args,
});
const text = (value: string): FakeStep => ({ type: "delta", text: value });

let db: JuneDb;
beforeEach(() => {
  db = JuneDb.open(":memory:");
});
afterEach(() => db.close());

async function turn(steps: readonly (readonly FakeStep[])[], policy?: Policy) {
  const gateway = FakeModelGateway.steps(steps);
  const evalApp = await createEvalApp({ db, userId: USER, gateway, ...(policy ? { policy } : {}) });
  const created = await evalApp.app.request("/sessions", { method: "POST" });
  const { sessionId } = (await created.json()) as { sessionId: string };
  const res = await evalApp.app.request(`/sessions/${sessionId}/messages`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ content: "schedule it" }),
  });
  await res.text();
  return { ...evalApp, gateway, sessionId };
}

const create = (cron: string) =>
  call("c1", "cronjob", { action: "create", cron, timezone: "UTC", prompt: "check the build" });
const toolAnswer = (gateway: FakeModelGateway): string =>
  gateway.calls[1]!.request.messages.filter((m) => m.role === "tool")
    .map((m) => m.content)
    .join("\n");

test("an allowed create stores a Schedule for the user with the Session as its origin", async () => {
  const { sessionId } = await turn(
    [[create(`*/${MIN_INTERVAL_MINUTES} * * * *`)], [text("ok")]],
    ALLOW_CRONJOB,
  );

  expect(db.rows("schedules")).toHaveLength(1);
  expect(db.rows("schedules")[0]).toMatchObject({
    user_id: USER,
    origin_session_id: sessionId,
    status: "active",
  });
});

test("a cron firing more often than every 15 minutes is refused", async () => {
  const { gateway } = await turn([[create("*/5 * * * *")], [text("ok")]], ALLOW_CRONJOB);

  expect(db.rows("schedules")).toHaveLength(0);
  expect(toolAnswer(gateway)).toContain("Too frequent");
});

test("an uneven cron with a short gap is refused as well", async () => {
  await turn([[create("0,10 * * * *")], [text("ok")]], ALLOW_CRONJOB);

  expect(db.rows("schedules")).toHaveLength(0);
});

test("the 21st active Schedule is refused and the 20 stay", async () => {
  await seedSchedulesFor(MAX_ACTIVE_SCHEDULES);

  const { gateway } = await turn([[create("0 * * * *")], [text("ok")]], ALLOW_CRONJOB);

  expect(db.rows("schedules")).toHaveLength(MAX_ACTIVE_SCHEDULES);
  expect(toolAnswer(gateway)).toContain("limit");
});

test("a paused Schedule does not count toward the cap", async () => {
  await seedSchedulesFor(MAX_ACTIVE_SCHEDULES - 1);
  await seedSchedule(db, USER, { id: "paused", status: "paused" });

  await turn([[create("0 * * * *")], [text("ok")]], ALLOW_CRONJOB);

  expect(db.rows("schedules")).toHaveLength(MAX_ACTIVE_SCHEDULES + 1);
});

async function seedSchedulesFor(count: number): Promise<void> {
  for (let i = 0; i < count; i += 1) await seedSchedule(db, USER, { id: `s${i}` });
}

test("`cronjob` is denied to the scheduler Principal: a Run cannot create a Schedule", async () => {
  const gateway = FakeModelGateway.steps([
    [call("c1", "cronjob", { action: "create", cron: "0 * * * *", prompt: "more" }), RUN_USAGE],
    [text("could not"), RUN_USAGE],
  ]);
  const clock = fakeClock(FIRE_MS + 1_000);
  await seedSchedule(db, USER);
  const env = await createRunWorker({ db, gateway, clock, userId: USER });

  await env.scheduler.tick(clock.ms);
  await env.worker.runner.drain();

  expect(db.rows("tool_calls").map((r) => [r.tool, r.verdict])).toEqual([["cronjob", "deny"]]);
  expect(db.rows("schedules")).toHaveLength(1);
});

test("`cronjob` is denied to the subagent Principal even when the parent may call it", async () => {
  await turn(
    [
      [call("p1", "delegate_task", { task: "schedule it" })],
      [create("0 * * * *")],
      [text("tried")],
      [text("done")],
    ],
    ALLOW_CRONJOB,
  );

  const child = db.rows("tool_calls").find((r) => r.tool === "cronjob")!;
  expect(child.parent_tool_call_id).not.toBeNull();
  expect(child.verdict).toBe("deny");
  expect(db.rows("schedules")).toHaveLength(0);
});
