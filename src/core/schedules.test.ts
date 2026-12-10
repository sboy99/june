import { expect, test } from "bun:test";

import { RUN_JOB, runJobId } from "./schedules.ts";

test("the Run Job id is the schedule id and the UTC fire time", () => {
  const fireTime = Date.UTC(2026, 0, 2, 9, 0, 0);

  expect(runJobId("sch1", fireTime)).toBe("schedule.run:sch1:2026-01-02T09:00:00.000Z");
  expect(RUN_JOB).toBe("schedule.run");
});

test("the Run Job id is identical for the same Schedule and fire time, and differs otherwise", () => {
  const fireTime = Date.UTC(2026, 0, 2, 9, 0, 0);

  expect(runJobId("sch1", fireTime)).toBe(runJobId("sch1", fireTime));
  expect(runJobId("sch1", fireTime)).not.toBe(runJobId("sch2", fireTime));
  expect(runJobId("sch1", fireTime)).not.toBe(runJobId("sch1", fireTime + 60_000));
});
