import { expect, test } from "bun:test";

import type { IClock, IIdGenerator, IJobStore, JobRecord } from "@june/core";

import { JobQueue } from "./job-queue.ts";

const record = (id: string): JobRecord => ({
  id,
  kind: "noop",
  payload: "{}",
  status: "running",
  attempts: 1,
  maxAttempts: 3,
  runAt: 0,
  leaseUntil: 1,
  lastError: null,
});

function setup(claimable: readonly string[]) {
  const released: string[][] = [];
  const pending = [...claimable];
  const store: IJobStore = {
    insert: async () => record("x"),
    claimNext: async () => {
      const id = pending.shift();
      return id ? record(id) : null;
    },
    markDone: async () => {},
    markFailed: async () => {},
    get: async () => null,
    releaseLeases: async (ids) => void released.push([...ids]),
  };
  const clock: IClock = { now: () => new Date(0) };
  const ids = { next: () => "id", nextTraceId: () => "t" } as unknown as IIdGenerator;
  return { queue: new JobQueue(store, { leaseMs: 10, clock, ids }), released };
}

test("releaseHeld hands back only the jobs claimed and not yet finished", async () => {
  const { queue, released } = setup(["a", "b", "c"]);
  const a = await queue.claim();
  const b = await queue.claim();
  await queue.claim();
  await queue.complete(a!);
  await queue.fail(b!, "boom");

  await queue.releaseHeld();

  expect(released).toEqual([["c"]]);
});
