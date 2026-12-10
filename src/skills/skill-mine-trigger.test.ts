import { expect, test } from "bun:test";

import { REFLECTION_JOB, SKILL_MINE_JOB } from "@june/core";
import type { JobRecord, ReflectionPayload } from "@june/core";

import { enqueueSkillMine } from "./skill-mine-trigger.ts";

const PAYLOAD: ReflectionPayload = {
  userId: "local",
  turnIds: ["u1", "u2"],
  since: "s",
  windowEnd: "e",
  inputMemoryIds: ["m1"],
};

const reflectionJob = (id = "reflection.run:local:abc"): JobRecord => ({
  id,
  kind: REFLECTION_JOB,
  payload: JSON.stringify(PAYLOAD),
  status: "running",
  attempts: 1,
  maxAttempts: 5,
  runAt: 0,
  leaseUntil: null,
  lastError: null,
});

class FakeJobs {
  rows = new Map<string, { kind: string; payload: unknown }>();
  public async get(id: string) {
    return this.rows.has(id) ? ({ id } as JobRecord) : null;
  }
  public async enqueue(kind: string, options: { id?: string; payload?: unknown } = {}) {
    this.rows.set(options.id!, { kind, payload: options.payload });
  }
}

test("enqueues one miner Job for a finished Reflection, carrying its Window and no Memory ids", async () => {
  const jobs = new FakeJobs();

  const outcome = await enqueueSkillMine(jobs, reflectionJob());

  expect(outcome).toBe("enqueued");
  expect(jobs.rows.get("skills.mine:reflection.run:local:abc")).toEqual({
    kind: SKILL_MINE_JOB,
    payload: { userId: "local", turnIds: ["u1", "u2"], since: "s" },
  });
});

test("enqueueing the same Reflection again is a no-op", async () => {
  const jobs = new FakeJobs();
  await enqueueSkillMine(jobs, reflectionJob());

  const outcome = await enqueueSkillMine(jobs, reflectionJob());

  expect(outcome).toBe("queued");
  expect(jobs.rows.size).toBe(1);
});
