import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { JuneDb } from "./june-db.ts";
import {
  describeScheduleRepositories,
  runRecord,
  scheduleRecord,
} from "./schedule-repositories.contract.ts";
import { SqliteRunRepository, SqliteScheduleRepository } from "./sqlite-schedule-repositories.ts";
import { SqliteSessionRepository } from "./sqlite-session-repositories.ts";

const dirs: string[] = [];
const dbs: JuneDb[] = [];

function openDb(): JuneDb {
  const dir = mkdtempSync(join(tmpdir(), "june-schedules-"));
  dirs.push(dir);
  const db = JuneDb.open(join(dir, "j.db"));
  dbs.push(db);
  return db;
}

afterEach(() => {
  for (const db of dbs.splice(0)) db.close();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describeScheduleRepositories("sqlite", async () => {
  const db = openDb();
  const sessions = new SqliteSessionRepository(db);
  return {
    schedules: new SqliteScheduleRepository(db),
    runs: new SqliteRunRepository(db),
    seedSession: (userId, sessionId) =>
      sessions.insert({
        id: sessionId,
        userId,
        channel: "api",
        createdAt: "2026-01-01T00:00:00.000Z",
      }),
  };
});

test("migration 0006 creates schedules and runs with a required user_id, and tool_calls.parent_tool_call_id", () => {
  const db = openDb();

  expect(db.columns("schedules")).toEqual(
    expect.arrayContaining([
      "id",
      "user_id",
      "cron",
      "timezone",
      "prompt",
      "origin_session_id",
      "status",
      "next_run_at",
      "created_at",
    ]),
  );
  expect(db.columns("runs")).toEqual(
    expect.arrayContaining([
      "id",
      "user_id",
      "schedule_id",
      "session_id",
      "fire_time",
      "status",
      "error",
      "started_at",
      "finished_at",
    ]),
  );
  expect(db.columns("tool_calls")).toContain("parent_tool_call_id");
});

test("a Schedule or Run without a user is rejected", async () => {
  const db = openDb();
  await new SqliteSessionRepository(db).insert({
    id: "s1",
    userId: "local",
    channel: "api",
    createdAt: "now",
  });
  const schedules = new SqliteScheduleRepository(db);
  const runs = new SqliteRunRepository(db);

  const noUserSchedule = { ...scheduleRecord(), userId: undefined } as unknown as Parameters<
    typeof schedules.insert
  >[0];
  const noUserRun = {
    ...runRecord({ sessionId: "s1" }),
    userId: undefined,
  } as unknown as Parameters<typeof runs.insert>[0];

  await expect(schedules.insert(noUserSchedule)).rejects.toThrow();
  await expect(runs.insert(noUserRun)).rejects.toThrow();
});
