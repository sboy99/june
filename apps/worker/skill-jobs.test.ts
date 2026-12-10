import { expect, test } from "bun:test";

import type { Envelope, JobRecord, SkillStagePayload } from "@june/core";

import { SkillForgetJob, SkillMineJob, SkillReviewJob, SkillStageJob } from "./skill-jobs/index.ts";

const ENVELOPE = { userId: "u1" } as unknown as Envelope;
const jobOf = (payload: unknown): JobRecord =>
  ({ id: "j1", payload: JSON.stringify(payload) }) as unknown as JobRecord;

test("forget job removes the payload user's Skills", async () => {
  const forgotten: string[] = [];
  const job = new SkillForgetJob({
    forget: async (userId) => {
      forgotten.push(userId);
      return 1;
    },
  });

  await job.handle(jobOf({ userId: "u1" }));

  expect(forgotten).toEqual(["u1"]);
});

test("review job applies the payload's request", async () => {
  const applied: unknown[] = [];
  const job = new SkillReviewJob({
    apply: async (request) => {
      applied.push(request);
      return {} as never;
    },
  });

  await job.handle(jobOf({ userId: "u1", name: "s", action: "promote" }));

  expect(applied).toEqual([{ userId: "u1", name: "s", action: "promote" }]);
});

test("stage job stages the named Version with the payload's grant", async () => {
  const staged: unknown[] = [];
  const job = new SkillStageJob({
    stage: async (userId, name, request) => {
      staged.push([userId, name, request]);
      return {} as never;
    },
  });
  const payload: SkillStagePayload = { userId: "u1", name: "s", version: 2, creatorGrant: [] };

  await job.handle(jobOf(payload));

  expect(staged).toEqual([["u1", "s", { version: 2, creatorGrant: [] }]]);
});

const MINED = [
  { status: "written", name: "a", version: 1 },
  { status: "skipped", name: "b" },
  { status: "written", name: "c", version: 3 },
];
const miner = { handle: async () => MINED as never };

function recordingQueue(queued: unknown[]) {
  return {
    get: async () => undefined,
    enqueue: async (_kind: string, options: { payload: unknown }) => {
      queued.push(options.payload);
    },
  } as never;
}

test("mine job queues a stage job for each written Version when staging is on", async () => {
  const queued: unknown[] = [];
  const job = new SkillMineJob(miner, { queue: recordingQueue(queued), creatorGrant: [] });

  await job.handle(jobOf({ userId: "u1" }), ENVELOPE);

  expect(queued).toEqual([
    { userId: "u1", name: "a", version: 1, creatorGrant: [] },
    { userId: "u1", name: "c", version: 3, creatorGrant: [] },
  ]);
});

test("mine job queues nothing when staging is off", async () => {
  const queued: unknown[] = [];
  const job = new SkillMineJob(miner, { queue: recordingQueue(queued) });

  await job.handle(jobOf({ userId: "u1" }), ENVELOPE);

  expect(queued).toEqual([]);
});
