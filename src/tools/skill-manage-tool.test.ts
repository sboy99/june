import { expect, test } from "bun:test";

import { fakeClock, fakeIds, SKILL_REVIEW_JOB } from "@june/core";
import type { Envelope, ISkillRepository, NewJob, Skill, SkillVersion } from "@june/core";

import { SkillManageTool } from "./skill-manage-tool.ts";

const envelope: Envelope = { userId: "u", sessionId: "s1", traceId: "t", principal: "user" };
const NOW = 1_000;

const skill = (over: Partial<Skill> = {}): Skill => ({
  userId: "u",
  name: "deploy",
  status: "active",
  activeVersion: 2,
  createdAt: "t",
  updatedAt: "t",
  ...over,
});
const version = (
  v: number,
  userId = "u",
  skillName = "deploy",
  promotedAt: string | null = "t",
): SkillVersion => ({
  userId,
  skillName,
  version: v,
  gitSha: "a".repeat(40),
  toolCeiling: ["files.read"],
  evalScore: 0.5,
  replay: null,
  promotedAt,
  createdAt: "t",
});

function build(
  skills: Skill[] = [skill(), skill({ userId: "other", name: "secret" })],
  versions: SkillVersion[] = [version(1), version(2), version(1, "other", "secret")],
) {
  const jobs: NewJob[] = [];
  const repo: Pick<ISkillRepository, "find" | "listByUser" | "listVersions"> = {
    find: async (userId, name) =>
      skills.find((s) => s.userId === userId && s.name === name) ?? null,
    listByUser: async (userId) => skills.filter((s) => s.userId === userId),
    listVersions: async (userId, name) =>
      versions.filter((v) => v.userId === userId && v.skillName === name),
  };
  const tool = new SkillManageTool({
    skills: repo,
    jobs: {
      insert: async (j) => {
        jobs.push(j);
        return { ...j, status: "pending", attempts: 0, leaseUntil: null, lastError: null };
      },
    },
    clock: fakeClock(NOW),
    ids: fakeIds(() => "job1"),
  });
  return { tool, jobs };
}

test("is high risk and has no promote action", () => {
  const { tool } = build();
  expect(tool.risk).toBe("high");
  expect(JSON.stringify(tool.parameters)).not.toContain("promote");
});

test("a promote action is rejected as invalid arguments", async () => {
  const { tool, jobs } = build();
  const result = await tool.execute({ action: "promote", name: "deploy" }, envelope);
  expect(result.ok).toBe(false);
  expect(jobs).toHaveLength(0);
});

test("list shows only the calling user's Skills", async () => {
  const { tool } = build();
  const result = await tool.execute({ action: "list" }, envelope);
  expect(result.output).toContain("deploy");
  expect(result.output).not.toContain("secret");
});

test("show reports versions and refuses another user's Skill as not found", async () => {
  const { tool } = build();
  const shown = await tool.execute({ action: "show", name: "deploy" }, envelope);
  expect(shown.ok).toBe(true);
  expect(shown.output).toContain("active");
  expect(shown.output).toContain("files.read");
  expect((await tool.execute({ action: "show", name: "secret" }, envelope)).ok).toBe(false);
});

test("rollback of a Version nobody promoted is refused and queues nothing", async () => {
  const { tool, jobs } = build(
    [skill({ activeVersion: 3 })],
    [version(1), version(2, "u", "deploy", null), version(3)],
  );

  const refused = await tool.execute({ action: "rollback", name: "deploy", version: 2 }, envelope);
  const defaulted = await tool.execute({ action: "rollback", name: "deploy" }, envelope);

  expect(refused.ok).toBe(false);
  expect(defaulted.ok).toBe(true);
  expect(jobs.map((j) => JSON.parse(j.payload).version)).toEqual([undefined]);
});

test("rollback queues a skills.review job for the calling user", async () => {
  const { tool, jobs } = build();
  const result = await tool.execute({ action: "rollback", name: "deploy", version: 1 }, envelope);
  expect(result.ok).toBe(true);
  expect(jobs[0]?.kind).toBe(SKILL_REVIEW_JOB);
  expect(JSON.parse(jobs[0]!.payload)).toEqual({
    userId: "u",
    name: "deploy",
    action: "rollback",
    version: 1,
  });
});

test("deactivate queues a skills.review job", async () => {
  const { tool, jobs } = build();
  const result = await tool.execute({ action: "deactivate", name: "deploy" }, envelope);
  expect(result.ok).toBe(true);
  expect(JSON.parse(jobs[0]!.payload)).toEqual({
    userId: "u",
    name: "deploy",
    action: "deactivate",
  });
});

test("another user's Skill cannot be rolled back or deactivated", async () => {
  const { tool, jobs } = build();
  for (const action of ["rollback", "deactivate"])
    expect((await tool.execute({ action, name: "secret" }, envelope)).ok).toBe(false);
  expect(jobs).toHaveLength(0);
});

test("a refused plan queues nothing", async () => {
  const { tool, jobs } = build([skill({ status: "staged", activeVersion: null })]);
  const result = await tool.execute({ action: "deactivate", name: "deploy" }, envelope);
  expect(result.ok).toBe(false);
  expect(jobs).toHaveLength(0);
});

test("an unattended Principal is refused in the tool itself", async () => {
  const { tool, jobs } = build();
  for (const principal of ["scheduler", "subagent"] as const) {
    expect(
      (await tool.execute({ action: "deactivate", name: "deploy" }, { ...envelope, principal })).ok,
    ).toBe(false);
  }
  expect(jobs).toHaveLength(0);
});
