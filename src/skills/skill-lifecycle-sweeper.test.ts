import { expect, test } from "bun:test";

import { fakeClock } from "@june/core";
import type {
  ILeaseLock,
  ISkillOutcomeRepository,
  ISkillRepository,
  Skill,
  SkillOutcome,
  SkillVersion,
} from "@june/core";

import {
  SkillLifecycleBusy,
  skillLifecycleLockName,
  SkillLifecycleSweeper,
} from "./skill-lifecycle-sweeper.ts";
import { SkillReviewer } from "./skill-reviewer.ts";

const NOW = Date.parse("2026-06-01T00:00:00.000Z");
const CONFIG = { minInjections: 5, maxBadRate: 0.3 };

const skill = (name: string, overrides: Partial<Skill> = {}): Skill => ({
  userId: "u",
  name,
  status: "active",
  activeVersion: 1,
  createdAt: "2026-05-01T00:00:00.000Z",
  updatedAt: "2026-05-01T00:00:00.000Z",
  ...overrides,
});

/** The slice of the Skill repository the sweeper and reviewer use. */
class FakeSkills {
  skills: readonly Skill[] = [];
  versions: readonly SkillVersion[] = [];
  public async save(skill: Skill): Promise<void> {
    this.skills = [
      ...this.skills.filter((s) => !(s.userId === skill.userId && s.name === skill.name)),
      skill,
    ];
  }
  public async find(userId: string, name: string): Promise<Skill | null> {
    return this.skills.find((s) => s.userId === userId && s.name === name) ?? null;
  }
  public async listByUser(userId: string): Promise<readonly Skill[]> {
    return this.skills.filter((s) => s.userId === userId);
  }
  public async addVersion(version: SkillVersion): Promise<void> {
    this.versions = [...this.versions, version];
  }
  public async listVersions(userId: string, name: string): Promise<readonly SkillVersion[]> {
    return this.versions.filter((v) => v.userId === userId && v.skillName === name);
  }
}

class FakeLock implements ILeaseLock {
  readonly held = new Set<string>();
  public async tryAcquire(name: string): Promise<boolean> {
    if (this.held.has(name)) return false;
    this.held.add(name);
    return true;
  }
  public async release(name: string): Promise<void> {
    this.held.delete(name);
  }
}

async function setup(
  outcomes: readonly (SkillOutcome & { userId?: string })[],
  skills: readonly Skill[] = [],
) {
  const repo = new FakeSkills();
  for (const s of skills) {
    await repo.save(s);
    await repo.addVersion({
      userId: s.userId,
      skillName: s.name,
      version: 1,
      gitSha: "a".repeat(40),
      toolCeiling: [],
      evalScore: null,
      replay: null,
      promotedAt: "t",
      createdAt: "t",
    });
  }
  const source: ISkillOutcomeRepository = {
    listOutcomes: async (userId) => outcomes.filter((o) => (o.userId ?? "u") === userId),
  };
  const lock = new FakeLock();
  const reviewer = new SkillReviewer({
    skills: repo as unknown as ISkillRepository,
    store: { rollback: async () => "b".repeat(40) },
    clock: fakeClock(NOW),
  });
  const sweeper = new SkillLifecycleSweeper({
    skills: repo,
    outcomes: source,
    reviewer,
    lock,
    config: CONFIG,
    clock: fakeClock(NOW),
  });
  return { repo, lock, sweeper };
}

const outcome = (
  skillName: string,
  injections: number,
  badTurns: number,
  version = 1,
): SkillOutcome => ({ skillName, version, injections, badTurns });

test("a Skill under N injections is never deprecated, whatever its Feedback", async () => {
  const { repo, sweeper } = await setup([outcome("new", 4, 4)], [skill("new")]);

  const { report } = await sweeper.sweep("u", { dryRun: false });

  expect(report.deprecated).toEqual([]);
  expect((await repo.find("u", "new"))?.status).toBe("active");
});

test("a Skill at N injections with a bad rate over the limit is deprecated and has no active Version", async () => {
  const { repo, sweeper } = await setup([outcome("weak", 5, 2)], [skill("weak")]);

  const { report, applied } = await sweeper.sweep("u", { dryRun: false });

  expect(applied).toBe(true);
  expect(report.deprecated).toEqual([
    { skillName: "weak", version: 1, injections: 5, badTurns: 2, badRate: 0.4 },
  ]);
  expect(await repo.find("u", "weak")).toMatchObject({ status: "deprecated", activeVersion: null });
  expect(await repo.listVersions("u", "weak")).toHaveLength(1);
});

test("a rate equal to the limit, a good Skill and a non-active Skill are left alone", async () => {
  const { repo, sweeper } = await setup(
    [outcome("edge", 10, 3), outcome("good", 10, 0), outcome("staged", 10, 10)],
    [skill("edge"), skill("good"), skill("staged", { status: "staged", activeVersion: null })],
  );

  const { report } = await sweeper.sweep("u", { dryRun: false });

  expect(report.deprecated).toEqual([]);
  expect((await repo.find("u", "edge"))?.status).toBe("active");
});

test("only Feedback on the active Version counts", async () => {
  const { sweeper } = await setup([outcome("s", 10, 10, 1)], [skill("s", { activeVersion: 2 })]);

  expect((await sweeper.sweep("u", { dryRun: true })).report.deprecated).toEqual([]);
});

test("the dry-run report equals the applied one and changes nothing", async () => {
  const { repo, sweeper } = await setup([outcome("weak", 6, 6)], [skill("weak")]);

  const dry = await sweeper.sweep("u", { dryRun: true });
  expect((await repo.find("u", "weak"))?.status).toBe("active");
  const applied = await sweeper.sweep("u", { dryRun: false });

  expect(dry.applied).toBe(false);
  expect(applied.report).toEqual(dry.report);
  expect((await repo.find("u", "weak"))?.status).toBe("deprecated");
});

test("a deprecated Skill can be rolled back to active by a person", async () => {
  const { repo, sweeper } = await setup([outcome("weak", 6, 6)], [skill("weak")]);
  await sweeper.sweep("u", { dryRun: false });
  const reviewer = new SkillReviewer({
    skills: repo as unknown as ISkillRepository,
    store: { rollback: async () => "c".repeat(40) },
    clock: fakeClock(NOW),
  });

  const outcomeOfRollback = await reviewer.apply({ userId: "u", name: "weak", action: "rollback" });

  expect(outcomeOfRollback.status).toBe("rolled_back");
  expect(await repo.find("u", "weak")).toMatchObject({ status: "active", activeVersion: 2 });
});

test("a held lock throws SkillLifecycleBusy, changes nothing and a second sweep of another user still runs", async () => {
  const { repo, lock, sweeper } = await setup([outcome("weak", 6, 6)], [skill("weak")]);
  await lock.tryAcquire(skillLifecycleLockName("u"));

  await expect(sweeper.sweep("u", { dryRun: false })).rejects.toBeInstanceOf(SkillLifecycleBusy);
  expect((await repo.find("u", "weak"))?.status).toBe("active");
  expect((await sweeper.sweep("other", { dryRun: false })).report.deprecated).toEqual([]);
});

test("the lock is released after a sweep", async () => {
  const { lock, sweeper } = await setup([]);

  await sweeper.sweep("u", { dryRun: false });

  expect(lock.held.size).toBe(0);
});

test("another user's Skills are never touched", async () => {
  const { repo, sweeper } = await setup(
    [{ ...outcome("weak", 6, 6), userId: "other" }],
    [skill("weak", { userId: "other" }), skill("weak")],
  );

  await sweeper.sweep("u", { dryRun: false });

  expect((await repo.find("other", "weak"))?.status).toBe("active");
  expect((await repo.find("u", "weak"))?.status).toBe("active");
});
