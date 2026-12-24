import { expect, test } from "bun:test";

import { liveEventSchema } from "../events.ts";

test.each([
  { type: "ready" },
  { type: "approval_changed", approvalId: "a1", sessionId: "s1", status: "pending" },
  { type: "memory_changed" },
  { type: "schedule_changed" },
  { type: "job_changed", scheduleId: "c1", runId: "r1", sessionId: "s1", status: "failed" },
  { type: "warn", sessionId: "s1", messageId: "m1", kind: "error" },
])("accepts a $type event", (event) => {
  expect(liveEventSchema.parse(event) as unknown).toEqual(event);
});

test("rejects an event type it does not know, and a status the wire does not carry", () => {
  expect(liveEventSchema.safeParse({ type: "sky_changed" }).success).toBe(false);
  const timedOut = {
    type: "approval_changed",
    approvalId: "a",
    sessionId: "s",
    status: "timed_out",
  };
  expect(liveEventSchema.safeParse(timedOut).success).toBe(false);
});
