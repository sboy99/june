import { afterEach, expect, test } from "bun:test";

import { fakeClock, fakeIds, runJobId, type Schedule } from "@june/core";
import { CATCH_UP_GRACE_MS, Scheduler } from "@june/scheduler";
import {
  JuneDb,
  SqliteAuditLog,
  SqliteScheduleFirer,
  SqliteScheduleRepository,
  SqliteSessionRepository,
  SqliteUserRepository,
} from "@june/store";

const dbs: JuneDb[] = [];
afterEach(() => {
  for (const db of dbs.splice(0)) db.close();
});

const at = (iso: string): number => Date.parse(iso);

const everyQuarterHour: Schedule = {
  id: "sch1",
  userId: "local",
  name: "Inbox",
  cron: "*/15 * * * *",
  timezone: "UTC",
  prompt: "summarize my inbox",
  originSessionId: "origin",
  status: "active",
  nextRunAt: "2026-03-01T10:00:00.000Z",
  createdAt: "2026-03-01T09:00:00.000Z",
};

async function setup(overrides: Partial<Schedule> = {}) {
  const db = JuneDb.open(":memory:");
  dbs.push(db);
  await new SqliteUserRepository(db).upsert("local", "2026-03-01T00:00:00.000Z");
  await new SqliteSessionRepository(db).insert({
    id: "origin",
    userId: "local",
    channel: "api",
    createdAt: "2026-03-01T00:00:00.000Z",
  });
  const schedules = new SqliteScheduleRepository(db);
  await schedules.insert({ ...everyQuarterHour, ...overrides });
  // A restart is a new Scheduler over the same database.
  const scheduler = () =>
    new Scheduler({
      clock: fakeClock(),
      ids: fakeIds(),
      schedules,
      firer: new SqliteScheduleFirer(db),
      audit: new SqliteAuditLog(db),
    });
  return { db, schedules, scheduler };
}

const jobIds = (db: JuneDb): string[] => db.rows("jobs").map((j) => String(j.id));

test("a due Schedule queues one Run Job and advances to the next fire time", async () => {
  const { db, schedules, scheduler } = await setup();

  const queued = await scheduler().tick(at("2026-03-01T10:00:20Z"));

  expect(queued).toBe(1);
  expect(jobIds(db)).toEqual([runJobId("sch1", at("2026-03-01T10:00:00Z"))]);
  expect(JSON.parse(String(db.rows("jobs")[0]?.payload))).toEqual({
    userId: "local",
    scheduleId: "sch1",
    fireTime: "2026-03-01T10:00:00.000Z",
  });
  expect((await schedules.findById("local", "sch1"))?.nextRunAt).toBe("2026-03-01T10:15:00.000Z");
});

test("a Schedule that is not due yet is left alone", async () => {
  const { db, scheduler } = await setup();

  expect(await scheduler().tick(at("2026-03-01T09:59:59Z"))).toBe(0);
  expect(jobIds(db)).toEqual([]);
});

test("ticking again, or ticking after a restart, queues the same fire time once", async () => {
  const { db, scheduler } = await setup();
  const now = at("2026-03-01T10:00:20Z");

  await scheduler().tick(now);
  await scheduler().tick(now);
  await scheduler().tick(now + 15_000);

  expect(jobIds(db)).toHaveLength(1);
});

test("a Schedule whose Job was queued just before a crash is not fired twice", async () => {
  const { db, schedules, scheduler } = await setup();
  await scheduler().tick(at("2026-03-01T10:00:20Z"));
  // The crash rolled the Schedule back; the Job survived. The re-fire reuses the Job id.
  await schedules.update("local", "sch1", { nextRunAt: "2026-03-01T10:00:00.000Z" }, 20);

  await scheduler().tick(at("2026-03-01T10:00:40Z"));

  expect(jobIds(db)).toHaveLength(1);
});

test("after downtime, one catch-up Run for the latest missed fire; older misses are skipped and audited", async () => {
  const { db, schedules, scheduler } = await setup();

  // Down from 10:00 to 10:50: fires at 10:00, 10:15, 10:30, 10:45 were missed.
  const queued = await scheduler().tick(at("2026-03-01T10:50:00Z"));

  expect(queued).toBe(1);
  expect(jobIds(db)).toEqual([runJobId("sch1", at("2026-03-01T10:45:00Z"))]);
  expect((await schedules.findById("local", "sch1"))?.nextRunAt).toBe("2026-03-01T11:00:00.000Z");
  const audit = db.rows("audit_log").filter((row) => row.action === "schedule.missed");
  expect(audit).toHaveLength(1);
  expect(audit[0]).toMatchObject({ user_id: "local", principal: "scheduler" });
});

test("a miss older than the grace window is skipped and audited, with no Run", async () => {
  const { db, schedules, scheduler } = await setup({
    cron: "0 9 * * *",
    nextRunAt: "2026-03-01T09:00:00.000Z",
  });
  // Down for two and a half days; the latest miss (03-03 09:00) is six hours old.
  const now = at("2026-03-03T15:00:00Z");
  expect(now - at("2026-03-03T09:00:00Z")).toBeGreaterThan(CATCH_UP_GRACE_MS);

  const queued = await scheduler().tick(now);

  expect(queued).toBe(0);
  expect(jobIds(db)).toEqual([]);
  expect(db.rows("audit_log").filter((row) => row.action === "schedule.missed")).toHaveLength(1);
  const next = (await schedules.findById("local", "sch1"))?.nextRunAt ?? "";
  expect(Date.parse(next)).toBeGreaterThan(now);
});

test("a paused Schedule does not fire", async () => {
  const { db, scheduler } = await setup({ status: "paused" });

  expect(await scheduler().tick(at("2026-03-01T10:30:00Z"))).toBe(0);
  expect(jobIds(db)).toEqual([]);
});

test("a tick without the lease does nothing", async () => {
  const { db, schedules } = await setup();
  const locked = new Scheduler({
    clock: fakeClock(),
    ids: fakeIds(),
    schedules,
    firer: new SqliteScheduleFirer(db),
    audit: new SqliteAuditLog(db),
    lock: { tryAcquire: async () => false },
  });

  expect(await locked.tick(at("2026-03-01T10:00:20Z"))).toBe(0);
  expect(jobIds(db)).toEqual([]);
});
