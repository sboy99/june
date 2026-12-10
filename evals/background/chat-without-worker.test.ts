import { afterEach, beforeEach, expect, test } from "bun:test";

import { FakeModelGateway } from "@june/gateway";
import { JuneDb } from "@june/store";

import { createEvalApp } from "../support/eval-app.ts";
import { FIRE_MS, RUN_USAGE, seedSchedule } from "../support/runs.ts";

const USER = "chatter";

let db: JuneDb;
beforeEach(() => {
  db = JuneDb.open(":memory:");
});
afterEach(() => db.close());

test("chat works with the worker stopped: a due Schedule and a queued Run Job stay untouched", async () => {
  const schedule = await seedSchedule(db, USER);
  const gateway = FakeModelGateway.steps([[{ type: "delta", text: "Hello!" }, RUN_USAGE]]);
  const app = await createEvalApp({ db, userId: USER, gateway });
  db.run(
    "INSERT INTO jobs (id, kind, payload, status, attempts, max_attempts, run_at, created_at, updated_at) VALUES (?, 'schedule.run', '{}', 'pending', 0, 3, ?, ?, ?)",
    "schedule.run:sch1:fake",
    FIRE_MS,
    FIRE_MS,
    FIRE_MS,
  );
  const { sessionId } = (await (await app.app.request("/sessions", { method: "POST" })).json()) as {
    sessionId: string;
  };

  const res = await app.app.request(`/sessions/${sessionId}/messages`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ content: "hi" }),
  });
  const body = await res.text();

  expect(res.status).toBe(200);
  expect(body).toContain("Hello!");
  expect(
    db
      .rows("messages")
      .filter((m) => m.session_id === sessionId)
      .map((m) => m.role),
  ).toEqual(["user", "assistant"]);
  expect(db.rows("jobs").find((j) => j.kind === "schedule.run")).toMatchObject({
    status: "pending",
  });
  expect(db.rows("runs")).toHaveLength(0);
  expect(db.rows("schedules")[0]).toMatchObject({
    id: schedule.id,
    next_run_at: schedule.nextRunAt,
  });
});
