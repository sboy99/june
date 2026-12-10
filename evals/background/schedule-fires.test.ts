import { afterEach, beforeEach, expect, test } from "bun:test";

import { fakeClock } from "@june/core";
import { FakeModelGateway } from "@june/gateway";
import { JuneDb, SqliteScheduleRepository } from "@june/store";

import { answer, createRunWorker, FIRE_MS, seedSchedule } from "../support/runs.ts";

const USER = "scheduled-user";
const TICK_MS = 15_000;
const ONE_MINUTE_MS = 60_000;

let db: JuneDb;
beforeEach(() => {
  db = JuneDb.open(":memory:");
});
afterEach(() => db.close());

const delivered = (originSessionId: string) =>
  db
    .rows("messages")
    .filter((m) => m.session_id === originSessionId && m.kind === "scheduled_result");

test("a Schedule fires within one minute of its time across a restart, exactly once", async () => {
  const clock = fakeClock(FIRE_MS - 40_000);
  const gateway = FakeModelGateway.steps(answer("Inbox: 3 new mails."));
  const schedule = await seedSchedule(db, USER);
  let env = await createRunWorker({ db, gateway, clock, userId: USER });
  let firedAt: number | null = null;

  // The worker ticks every 15 s. It is restarted (a new worker over the same database) mid-way.
  for (let i = 0; i < 12; i += 1) {
    if (i === 2) env = await createRunWorker({ db, gateway, clock, userId: USER });
    await env.scheduler.tick(clock.ms);
    await env.worker.runner.drain();
    if (firedAt === null && db.rows("runs").length > 0) firedAt = clock.ms;
    clock.advance(TICK_MS);
  }

  expect(firedAt).not.toBeNull();
  expect(firedAt! - FIRE_MS).toBeLessThanOrEqual(ONE_MINUTE_MS);
  expect(db.rows("runs")).toHaveLength(1);
  expect(db.rows("jobs").filter((j) => j.kind === "schedule.run")).toHaveLength(1);
  expect(delivered(schedule.originSessionId)).toHaveLength(1);
  expect(gateway.calls).toHaveLength(1);
});

test("a worker that restarts between the tick and the Run still delivers once", async () => {
  const clock = fakeClock(FIRE_MS + 5_000);
  const gateway = FakeModelGateway.steps(answer("done"));
  const schedule = await seedSchedule(db, USER);
  const first = await createRunWorker({ db, gateway, clock, userId: USER });
  await first.scheduler.tick(clock.ms);

  const second = await createRunWorker({ db, gateway, clock, userId: USER });
  for (let i = 0; i < 3; i += 1) {
    clock.advance(TICK_MS);
    await second.scheduler.tick(clock.ms);
    await second.worker.runner.drain();
  }

  expect(db.rows("runs")).toHaveLength(1);
  expect(delivered(schedule.originSessionId)).toHaveLength(1);
});

test("a Run's result reaches the origin Session, tagged as a scheduled result, from a fresh scheduler Session", async () => {
  const clock = fakeClock(FIRE_MS + 1_000);
  const schedule = await seedSchedule(db, USER);
  const env = await createRunWorker({
    db,
    gateway: FakeModelGateway.steps(answer("Inbox: 3 new mails.")),
    clock,
    userId: USER,
  });

  await env.scheduler.tick(clock.ms);
  await env.worker.runner.drain();

  const run = db.rows("runs")[0]!;
  expect(run).toMatchObject({ user_id: USER, schedule_id: schedule.id, status: "succeeded" });
  const runSession = db.rows("sessions").find((s) => s.id === run.session_id)!;
  expect(runSession).toMatchObject({ channel: "scheduler" });
  expect(runSession.id).not.toBe(schedule.originSessionId);
  expect(delivered(schedule.originSessionId).map((m) => [m.role, m.content])).toEqual([
    ["assistant", "Inbox: 3 new mails."],
  ]);
});

test("a deleted Schedule's queued Job skips itself with no Run and no delivery", async () => {
  const clock = fakeClock(FIRE_MS + 1_000);
  const schedule = await seedSchedule(db, USER);
  const gateway = FakeModelGateway.steps(answer("never"));
  const env = await createRunWorker({ db, gateway, clock, userId: USER });
  await env.scheduler.tick(clock.ms);
  await new SqliteScheduleRepository(db).delete(USER, schedule.id);

  await env.worker.runner.drain();

  expect(db.rows("runs")).toHaveLength(0);
  expect(gateway.calls).toHaveLength(0);
  expect(delivered(schedule.originSessionId)).toHaveLength(0);
  expect(db.rows("audit_log").filter((r) => r.action === "run.skipped")).toHaveLength(1);
});

test("a paused Schedule's queued Job skips itself with no Run and no delivery", async () => {
  const clock = fakeClock(FIRE_MS + 1_000);
  const schedule = await seedSchedule(db, USER);
  const gateway = FakeModelGateway.steps(answer("never"));
  const env = await createRunWorker({ db, gateway, clock, userId: USER });
  await env.scheduler.tick(clock.ms);
  await new SqliteScheduleRepository(db).setStatus(USER, schedule.id, "paused");

  await env.worker.runner.drain();

  expect(db.rows("runs")).toHaveLength(0);
  expect(gateway.calls).toHaveLength(0);
  expect(delivered(schedule.originSessionId)).toHaveLength(0);
  expect(db.rows("audit_log").filter((r) => r.action === "run.skipped")).toHaveLength(1);
});
