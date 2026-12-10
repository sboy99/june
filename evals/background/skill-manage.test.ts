import { afterEach, beforeEach, expect, test } from "bun:test";

import { DEFAULT_USER_RULES, defaultUserPolicy } from "@june/config";
import { fakeClock } from "@june/core";
import type { Budgets, ISkillRepository, Policy } from "@june/core";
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
const ALLOW: Policy = {
  ...defaultUserPolicy(BUDGETS),
  grant: DEFAULT_USER_RULES.map((rule) =>
    rule.tool === "skill_manage" ? { ...rule, verdict: "allow" as const } : rule,
  ),
};
const call = (callId: string, toolName: string, args: Record<string, unknown>): FakeStep => ({
  type: "tool_call",
  callId,
  toolName,
  args,
});
const text = (value: string): FakeStep => ({ type: "delta", text: value });
const deactivate = call("k1", "skill_manage", { action: "deactivate", name: "deploy" });

let db: JuneDb;
beforeEach(() => {
  db = JuneDb.open(":memory:");
});
afterEach(() => db.close());

const reviewJobs = () => db.rows("jobs").filter((r) => r.kind === "skills.review");

async function seedSkill(userId: string, name: string, repo: ISkillRepository): Promise<void> {
  await repo.save({
    userId,
    name,
    status: "active",
    activeVersion: 1,
    createdAt: "t",
    updatedAt: "t",
  });
  await repo.addVersion({
    userId,
    skillName: name,
    version: 1,
    gitSha: "a".repeat(40),
    toolCeiling: [],
    evalScore: null,
    replay: null,
    createdAt: "t",
  });
}

async function turn(steps: readonly (readonly FakeStep[])[], policy?: Policy) {
  const evalApp = await createEvalApp({
    db,
    userId: USER,
    gateway: FakeModelGateway.steps(steps),
    ...(policy ? { policy } : {}),
  });
  await seedSkill(USER, "deploy", evalApp.skillRepository);
  await seedSkill("other", "deploy", evalApp.skillRepository);
  const created = await evalApp.app.request("/sessions", { method: "POST" });
  const { sessionId } = (await created.json()) as { sessionId: string };
  const res = await evalApp.app.request(`/sessions/${sessionId}/messages`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ content: "turn it off" }),
  });
  await res.text();
}

test("an allowed deactivate queues one review job for the calling user only", async () => {
  await turn([[deactivate], [text("ok")]], ALLOW);

  const jobs = reviewJobs();
  expect(jobs).toHaveLength(1);
  expect(JSON.parse(String(jobs[0]!.payload))).toEqual({
    userId: USER,
    name: "deploy",
    action: "deactivate",
  });
});

test("criterion 9: `skill_manage` is denied to the subagent Principal even when the parent may call it", async () => {
  await turn(
    [
      [call("p1", "delegate_task", { task: "turn it off" })],
      [deactivate],
      [text("tried")],
      [text("done")],
    ],
    ALLOW,
  );

  const child = db.rows("tool_calls").find((r) => r.tool === "skill_manage")!;
  expect(child.parent_tool_call_id).not.toBeNull();
  expect(child.verdict).toBe("deny");
  expect(reviewJobs()).toHaveLength(0);
});

test("criterion 9: `skill_manage` is denied to the scheduler Principal", async () => {
  const gateway = FakeModelGateway.steps([
    [deactivate, RUN_USAGE],
    [text("could not"), RUN_USAGE],
  ]);
  const clock = fakeClock(FIRE_MS + 1_000);
  await seedSchedule(db, USER);
  const env = await createRunWorker({ db, gateway, clock, userId: USER });

  await env.scheduler.tick(clock.ms);
  await env.worker.runner.drain();

  expect(db.rows("tool_calls").map((r) => [r.tool, r.verdict])).toEqual([["skill_manage", "deny"]]);
});
