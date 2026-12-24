import { afterEach, expect, test } from "bun:test";

import type { NewJob, Schedule } from "@june/core";

import { JuneDb } from "./june-db.ts";
import { SqliteScheduleFirer } from "./sqlite-schedule-firer.ts";
import { SqliteScheduleRepository } from "./sqlite-schedule-repositories.ts";
import { SqliteSessionRepository, SqliteUserRepository } from "./sqlite-session-repositories.ts";

const dbs: JuneDb[] = [];
afterEach(() => {
  for (const db of dbs.splice(0)) db.close();
});

const schedule: Schedule = {
  id: "sch1",
  userId: "local",
  name: "Wind",
  cron: "*/15 * * * *",
  timezone: "UTC",
  prompt: "summarize",
  originSessionId: "s1",
  status: "active",
  nextRunAt: "2026-03-01T10:00:00.000Z",
  createdAt: "2026-03-01T09:00:00.000Z",
};

const job = (id = "schedule.run:sch1:2026-03-01T10:00:00.000Z"): NewJob => ({
  id,
  kind: "schedule.run",
  payload: "{}",
  maxAttempts: 3,
  runAt: 1,
  now: 1,
});

async function setup(overrides: Partial<Schedule> = {}) {
  const db = JuneDb.open(":memory:");
  dbs.push(db);
  await new SqliteUserRepository(db).upsert("local", "2026-03-01T00:00:00.000Z");
  await new SqliteSessionRepository(db).insert({
    id: "s1",
    userId: "local",
    channel: "api",
    createdAt: "2026-03-01T00:00:00.000Z",
  });
  const schedules = new SqliteScheduleRepository(db);
  await schedules.insert({ ...schedule, ...overrides });
  return { db, schedules, firer: new SqliteScheduleFirer(db) };
}

test("firing queues the Run Job and moves the next fire time together", async () => {
  const { db, schedules, firer } = await setup();

  const fired = await firer.fire("sch1", schedule.nextRunAt, "2026-03-01T10:15:00.000Z", job());

  expect(fired).toBe(true);
  expect((await schedules.findById("local", "sch1"))?.nextRunAt).toBe("2026-03-01T10:15:00.000Z");
  expect(db.rows("jobs").map((j) => j.id)).toEqual(["schedule.run:sch1:2026-03-01T10:00:00.000Z"]);
});

test("firing from a stale next fire time changes nothing", async () => {
  const { db, schedules, firer } = await setup();
  await firer.fire("sch1", schedule.nextRunAt, "2026-03-01T10:15:00.000Z", job());

  const again = await firer.fire(
    "sch1",
    schedule.nextRunAt,
    "2026-03-01T10:15:00.000Z",
    job("other"),
  );

  expect(again).toBe(false);
  expect(db.rows("jobs")).toHaveLength(1);
  expect((await schedules.findById("local", "sch1"))?.nextRunAt).toBe("2026-03-01T10:15:00.000Z");
});

test("a paused or deleted Schedule is not fired", async () => {
  const paused = await setup({ status: "paused" });
  expect(await paused.firer.fire("sch1", schedule.nextRunAt, "x", job())).toBe(false);
  expect(paused.db.rows("jobs")).toHaveLength(0);

  const gone = await setup();
  expect(await gone.firer.fire("nope", schedule.nextRunAt, "x", job())).toBe(false);
});

test("a Job with an existing id is ignored but the Schedule still advances", async () => {
  const { db, schedules, firer } = await setup();
  await new SqliteScheduleFirer(db).fire(
    "sch1",
    schedule.nextRunAt,
    "2026-03-01T10:15:00.000Z",
    job(),
  );
  await schedules.update("local", "sch1", { nextRunAt: schedule.nextRunAt }, 20);

  const fired = await firer.fire("sch1", schedule.nextRunAt, "2026-03-01T10:15:00.000Z", job());

  expect(fired).toBe(true);
  expect(db.rows("jobs")).toHaveLength(1);
});
