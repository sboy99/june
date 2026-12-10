import { afterEach, beforeEach, expect, test } from "bun:test";

import { fakeClock } from "@june/core";
import { FakeModelGateway, type FakeStep } from "@june/gateway";
import { JuneDb } from "@june/store";

import { createEvalApp } from "../support/eval-app.ts";
import { rowsWithoutUserId } from "../support/memory-scan.ts";
import { answer, createRunWorker, FIRE_MS, RUN_USAGE, seedSchedule } from "../support/runs.ts";

const ALICE = "alice";
const BOB = "bob";
const call = (callId: string, toolName: string, args: Record<string, unknown>): FakeStep => ({
  type: "tool_call",
  callId,
  toolName,
  args,
});

let db: JuneDb;
beforeEach(() => {
  db = JuneDb.open(":memory:");
});
afterEach(() => db.close());

const noReply = () => FakeModelGateway.steps(answer("ok"));

test("another user's Schedules and Runs are never listed", async () => {
  await seedSchedule(db, ALICE, { id: "alice-s" });
  const bobSchedule = await seedSchedule(db, BOB, { id: "bob-s" });
  const alice = await createEvalApp({ db, userId: ALICE, gateway: noReply() });
  await alice.runs.insert({
    id: "bob-run",
    userId: BOB,
    scheduleId: "bob-s",
    fireTime: "2026-03-01T10:00:00.000Z",
    status: "succeeded",
    sessionId: bobSchedule.originSessionId,
    startedAt: "2026-03-01T10:00:00.000Z",
    finishedAt: null,
    error: null,
  });

  const schedules = (await (await alice.app.request("/schedules")).json()) as readonly {
    id: string;
  }[];
  const runs = (await (await alice.app.request("/runs")).json()) as readonly { id: string }[];

  expect(schedules.map((s) => s.id)).toEqual(["alice-s"]);
  expect(runs).toEqual([]);
});

test("another user's Schedule cannot be deleted or paused through the API", async () => {
  await seedSchedule(db, BOB, { id: "bob-s" });
  const alice = await createEvalApp({ db, userId: ALICE, gateway: noReply() });

  const deleted = await alice.app.request("/schedules/bob-s", { method: "DELETE" });
  const paused = await alice.app.request("/schedules/bob-s", {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ status: "paused" }),
  });

  expect([deleted.status, paused.status]).toEqual([404, 404]);
  expect(db.rows("schedules")[0]).toMatchObject({ id: "bob-s", user_id: BOB, status: "active" });
});

test("another user's Schedule is neither listed nor deleted by the cronjob tool", async () => {
  await seedSchedule(db, BOB, { id: "bob-s", prompt: "bob's private errand" });
  const gateway = FakeModelGateway.steps([
    [
      call("c1", "cronjob", { action: "list" }),
      call("c2", "cronjob", { action: "delete", id: "bob-s" }),
    ],
    [{ type: "delta", text: "done" }],
  ]);
  const alice = await createEvalApp({ db, userId: ALICE, gateway, policy: allowCronjob() });
  const created = await alice.app.request("/sessions", { method: "POST" });
  const { sessionId } = (await created.json()) as { sessionId: string };

  await (
    await alice.app.request(`/sessions/${sessionId}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ content: "list mine" }),
    })
  ).text();

  const answered = gateway.calls[1]!.request.messages.filter((m) => m.role === "tool")
    .map((m) => m.content)
    .join("\n");
  expect(answered).not.toContain("private errand");
  expect(db.rows("schedules")).toHaveLength(1);
});

function allowCronjob() {
  return {
    principal: "user" as const,
    grant: [
      { tool: "cronjob", verdict: "allow" as const },
      { tool: "delegate_task", verdict: "allow" as const },
      { tool: "files.list", verdict: "allow" as const },
    ],
    budgets: {
      maxSteps: 12,
      maxTokens: 60_000,
      maxCostUsd: 0.5,
      maxWallMs: 120_000,
      approvalTimeoutMs: 300_000,
    },
  };
}

test("Rule 1: every schedules, runs and child tool_calls row has a user_id", async () => {
  const clock = fakeClock(FIRE_MS + 1_000);
  await seedSchedule(db, ALICE);
  const worker = await createRunWorker({
    db,
    gateway: FakeModelGateway.steps([
      [call("c1", "files.list", { path: "." }), RUN_USAGE],
      [{ type: "delta", text: "ok" }, RUN_USAGE],
    ]),
    clock,
    userId: ALICE,
  });
  await worker.scheduler.tick(clock.ms);
  await worker.worker.runner.drain();
  const delegating = FakeModelGateway.steps([
    [call("p1", "delegate_task", { task: "list" })],
    [call("k1", "files.list", { path: "." })],
    [{ type: "delta", text: "listed" }],
    [{ type: "delta", text: "done" }],
  ]);
  const app = await createEvalApp({
    db,
    userId: ALICE,
    gateway: delegating,
    policy: allowCronjob(),
  });
  const { sessionId } = (await (await app.app.request("/sessions", { method: "POST" })).json()) as {
    sessionId: string;
  };
  await (
    await app.app.request(`/sessions/${sessionId}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ content: "go" }),
    })
  ).text();

  for (const table of ["schedules", "runs", "tool_calls"]) {
    expect(db.rows(table).length).toBeGreaterThan(0);
    expect(db.rows(table).filter((r) => typeof r.user_id !== "string" || r.user_id === "")).toEqual(
      [],
    );
  }
  expect(db.rows("tool_calls").some((r) => r.parent_tool_call_id)).toBe(true);
  expect(rowsWithoutUserId(db)).toEqual([]);
});
