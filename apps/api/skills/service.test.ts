import { expect, test } from "bun:test";

import { SKILL_REVIEW_JOB } from "@june/core";
import { InMemorySkillRepository } from "@june/store";

import { SkillsService } from "./service.ts";

const USER = "viewer";
const NOW = "2026-01-01T00:00:00.000Z";

async function setup() {
  const skills = new InMemorySkillRepository();
  await skills.save({
    userId: USER,
    name: "deploy",
    status: "staged",
    activeVersion: null,
    createdAt: NOW,
    updatedAt: NOW,
  });
  await skills.addVersion({
    userId: USER,
    skillName: "deploy",
    version: 1,
    gitSha: "1".repeat(40),
    toolCeiling: ["files.read"],
    evalScore: 0.5,
    replay: null,
    createdAt: NOW,
  });
  const inserted: { kind: string; payload: string }[] = [];
  const service = new SkillsService({
    skills,
    skillFiles: { read: async () => ({}) },
    jobs: {
      insert: async (job: { id: string; kind: string; payload: string }) => {
        inserted.push(job);
        return job;
      },
    } as never,
    userId: USER,
    clock: { now: () => new Date(NOW) },
    ids: { next: () => "job-1", nextTraceId: () => "0".repeat(32) },
  });
  return { service, inserted };
}

test("lists a summary of the user's Skills filtered by status", async () => {
  const { service } = await setup();

  expect(await service.listSkills("staged")).toEqual([
    {
      name: "deploy",
      status: "staged",
      activeVersion: null,
      latestVersion: 1,
      evalScore: 0.5,
      updatedAt: NOW,
    },
  ]);
  expect(await service.listSkills("active")).toEqual([]);
});

test("returns null for an unknown Skill and the shown Version for a known one", async () => {
  const { service } = await setup();

  expect(await service.showSkill("nope")).toBeNull();
  expect((await service.showSkill("deploy"))?.shown.version).toBe(1);
  expect(await service.showSkill("deploy", 9)).toBeNull();
});

test("queues a promote for a staged Skill and reports not_found for an unknown one", async () => {
  const { service, inserted } = await setup();

  expect(await service.requestReview("deploy", "promote")).toEqual({
    status: "queued",
    jobId: "job-1",
  });
  expect(inserted[0]?.kind).toBe(SKILL_REVIEW_JOB);
  expect(await service.requestReview("nope", "promote")).toEqual({ status: "not_found" });
});
