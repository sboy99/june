import { expect, test } from "bun:test";

import type { IRunRepository, IScheduleRepository, Run, Schedule } from "@june/core";

export interface ScheduleRepositories {
  readonly schedules: IScheduleRepository;
  readonly runs: IRunRepository;
  /** Makes the session exist, for implementations that enforce the reference. */
  readonly seedSession: (userId: string, sessionId: string) => Promise<void>;
}

export const scheduleRecord = (overrides: Partial<Schedule> = {}): Schedule => ({
  id: "sch1",
  userId: "local",
  name: "Notes",
  cron: "0 9 * * *",
  timezone: "Europe/London",
  prompt: "Summarise my notes",
  originSessionId: "s1",
  status: "active",
  nextRunAt: "2026-01-02T09:00:00.000Z",
  createdAt: "2026-01-01T00:00:00.000Z",
  ...overrides,
});

export const runRecord = (overrides: Partial<Run> = {}): Run => ({
  id: "run1",
  userId: "local",
  scheduleId: "sch1",
  sessionId: "rs1",
  fireTime: "2026-01-02T09:00:00.000Z",
  status: "running",
  error: null,
  startedAt: "2026-01-02T09:00:01.000Z",
  finishedAt: null,
  ...overrides,
});

/** Behaviour every Schedule and Run repository must have. */
export function describeScheduleRepositories(
  name: string,
  create: () => Promise<ScheduleRepositories>,
): void {
  const setup = async (): Promise<ScheduleRepositories> => {
    const repos = await create();
    for (const [userId, sessionId] of [
      ["local", "s1"],
      ["local", "rs1"],
      ["local", "rs2"],
      ["other", "os1"],
    ] as const) {
      await repos.seedSession(userId, sessionId);
    }
    return repos;
  };

  test(`${name}: a stored Schedule is found for its owner and carries every field`, async () => {
    const { schedules } = await setup();
    await schedules.insert(scheduleRecord());

    expect(await schedules.findById("local", "sch1")).toEqual(scheduleRecord());
  });

  test(`${name}: another user cannot find, pause or delete a Schedule`, async () => {
    const { schedules } = await setup();
    await schedules.insert(scheduleRecord());

    expect(await schedules.findById("other", "sch1")).toBeNull();
    expect(await schedules.setStatus("other", "sch1", "paused")).toBe(false);
    expect(await schedules.delete("other", "sch1")).toBe(false);
    expect(await schedules.findById("local", "sch1")).toEqual(scheduleRecord());
  });

  test(`${name}: Schedules list oldest first for the owner only`, async () => {
    const { schedules } = await setup();
    await schedules.insert(scheduleRecord({ id: "b", createdAt: "2026-01-01T00:00:02.000Z" }));
    await schedules.insert(scheduleRecord({ id: "a", createdAt: "2026-01-01T00:00:01.000Z" }));
    await schedules.insert(scheduleRecord({ id: "x", userId: "other", originSessionId: "os1" }));

    expect((await schedules.listByUser("local")).map((s) => s.id)).toEqual(["a", "b"]);
    expect((await schedules.listByUser("other")).map((s) => s.id)).toEqual(["x"]);
  });

  test(`${name}: insertIfUnderLimit counts only the owner's active Schedules and stops at the cap`, async () => {
    const { schedules } = await setup();
    await schedules.insert(scheduleRecord({ id: "p", status: "paused" }));
    await schedules.insert(scheduleRecord({ id: "x", userId: "other", originSessionId: "os1" }));

    expect(await schedules.insertIfUnderLimit(scheduleRecord({ id: "a" }), 1)).toBe(true);
    expect(await schedules.insertIfUnderLimit(scheduleRecord({ id: "b" }), 1)).toBe(false);

    expect((await schedules.listByUser("local")).map((s) => s.id).sort()).toEqual(["a", "p"]);
  });

  test(`${name}: pausing and resuming changes the status`, async () => {
    const { schedules } = await setup();
    await schedules.insert(scheduleRecord());

    expect(await schedules.setStatus("local", "sch1", "paused")).toBe(true);
    expect((await schedules.findById("local", "sch1"))?.status).toBe("paused");
    expect(await schedules.setStatus("local", "sch1", "active")).toBe(true);
    expect((await schedules.findById("local", "sch1"))?.status).toBe("active");
    expect(await schedules.setStatus("local", "missing", "paused")).toBe(false);
  });

  test(`${name}: deleting a Schedule removes it for good and keeps its Runs`, async () => {
    const { schedules, runs } = await setup();
    await schedules.insert(scheduleRecord());
    await runs.insert(runRecord());

    expect(await schedules.delete("local", "sch1")).toBe(true);

    expect(await schedules.findById("local", "sch1")).toBeNull();
    expect(await schedules.delete("local", "sch1")).toBe(false);
    expect(await runs.findById("local", "run1")).toEqual(runRecord());
  });

  test(`${name}: listDue returns active Schedules due at or before now, across users`, async () => {
    const { schedules } = await setup();
    await schedules.insert(scheduleRecord({ id: "due", nextRunAt: "2026-01-02T09:00:00.000Z" }));
    await schedules.insert(scheduleRecord({ id: "later", nextRunAt: "2026-01-02T09:00:01.000Z" }));
    await schedules.insert(
      scheduleRecord({ id: "paused", status: "paused", nextRunAt: "2026-01-01T00:00:00.000Z" }),
    );
    await schedules.insert(
      scheduleRecord({
        id: "theirs",
        userId: "other",
        originSessionId: "os1",
        nextRunAt: "2026-01-01T00:00:00.000Z",
      }),
    );

    const due = await schedules.listDue("2026-01-02T09:00:00.000Z");

    expect(due.map((s) => s.id).sort()).toEqual(["due", "theirs"]);
  });

  test(`${name}: update writes only the fields named, for the owner only`, async () => {
    const { schedules } = await setup();
    await schedules.insert(scheduleRecord());
    const changes = { name: "Depot", nextRunAt: "2026-01-03T09:00:00.000Z" };

    expect(await schedules.update("other", "sch1", changes, 20)).toBe("not_found");
    expect(await schedules.update("local", "missing", changes, 20)).toBe("not_found");
    expect(await schedules.update("local", "sch1", changes, 20)).toBe("updated");

    expect(await schedules.findById("local", "sch1")).toEqual(scheduleRecord(changes));
  });

  test(`${name}: update refuses to reactivate a Schedule past the cap`, async () => {
    const { schedules } = await setup();
    await schedules.insert(scheduleRecord({ id: "on" }));
    await schedules.insert(scheduleRecord({ id: "off", status: "paused" }));

    expect(await schedules.update("local", "off", { status: "active" }, 1)).toBe("at_limit");
    expect(await schedules.update("local", "on", { status: "active", prompt: "p" }, 1)).toBe(
      "updated",
    );

    expect((await schedules.findById("local", "off"))?.status).toBe("paused");
  });

  test(`${name}: a stored Run is found for its owner only`, async () => {
    const { runs } = await setup();
    await runs.insert(runRecord());

    expect(await runs.findById("local", "run1")).toEqual(runRecord());
    expect(await runs.findById("other", "run1")).toBeNull();
  });

  test(`${name}: finishing a Run records status, error and time once`, async () => {
    const { runs } = await setup();
    await runs.insert(runRecord());
    const outcome = {
      status: "failed",
      error: "budget",
      finishedAt: "2026-01-02T09:00:05.000Z",
    } as const;

    expect(await runs.finish("other", "run1", outcome)).toBe(false);
    expect(await runs.finish("local", "run1", outcome)).toBe(true);
    expect(
      await runs.finish("local", "run1", { ...outcome, status: "succeeded", error: null }),
    ).toBe(false);

    expect(await runs.findById("local", "run1")).toEqual(runRecord({ ...outcome }));
  });

  test(`${name}: Runs list newest first for the owner, optionally for one Schedule`, async () => {
    const { runs } = await setup();
    await runs.insert(runRecord({ id: "r1", startedAt: "2026-01-02T09:00:01.000Z" }));
    await runs.insert(
      runRecord({ id: "r2", sessionId: "rs2", startedAt: "2026-01-03T09:00:01.000Z" }),
    );
    await runs.insert(
      runRecord({ id: "r3", scheduleId: "sch2", startedAt: "2026-01-04T09:00:01.000Z" }),
    );
    await runs.insert(runRecord({ id: "r4", userId: "other", sessionId: "os1" }));

    expect((await runs.listByUser("local")).map((r) => r.id)).toEqual(["r3", "r2", "r1"]);
    expect((await runs.listByUser("local", { scheduleId: "sch1" })).map((r) => r.id)).toEqual([
      "r2",
      "r1",
    ]);
    expect((await runs.listByUser("local", { limit: 2 })).map((r) => r.id)).toEqual(["r3", "r2"]);
    await runs.finish("local", "r2", {
      status: "denied",
      error: "rm",
      finishedAt: "2026-01-05T00:00:00.000Z",
    });
    expect((await runs.listByUser("local", { status: "denied" })).map((r) => r.id)).toEqual(["r2"]);
    expect((await runs.listByUser("other")).map((r) => r.id)).toEqual(["r4"]);
  });
}
