import { expect, test } from "bun:test";

import type { JobCompletedEvent, JuneEvent } from "@june/core";

import { InProcessEventBus } from "./in-process-event-bus.ts";

const envelope = { userId: "u", sessionId: "s", traceId: "t", principal: "scheduler" } as const;
const completed = (jobId: string): JobCompletedEvent => ({
  type: "job.completed",
  envelope,
  occurredAt: "2026-01-01T00:00:00.000Z",
  payload: { jobId },
});
const failed: JuneEvent = {
  type: "job.failed",
  envelope,
  occurredAt: "2026-01-01T00:00:00.000Z",
  payload: { jobId: "x", attempts: 1 },
};

test("delivers an event only to subscribers of its type", async () => {
  const bus = new InProcessEventBus();
  const seen: string[] = [];
  bus.subscribe("job.completed", (e) => void seen.push(e.payload.jobId));

  await bus.publish(completed("a"));
  await bus.publish(failed);

  expect(seen).toEqual(["a"]);
});

test("stops delivering after unsubscribe", async () => {
  const bus = new InProcessEventBus();
  const seen: string[] = [];
  const off = bus.subscribe("job.completed", (e) => void seen.push(e.payload.jobId));

  await bus.publish(completed("a"));
  off();
  await bus.publish(completed("b"));

  expect(seen).toEqual(["a"]);
});

test("a throwing handler does not stop the others, and publish reports the error", async () => {
  const bus = new InProcessEventBus();
  const seen: string[] = [];
  bus.subscribe("job.completed", () => {
    throw new Error("boom");
  });
  bus.subscribe("job.completed", (e) => void seen.push(e.payload.jobId));

  await expect(bus.publish(completed("a"))).rejects.toThrow("1 event handler(s) failed");
  expect(seen).toEqual(["a"]);
});
