import { expect, test } from "bun:test";

import type {
  ISkillInjectionRepository,
  ISkillRepository,
  Skill,
  SkillInjection,
  SkillReplayReport,
  SkillVersion,
} from "@june/core";

export const skillRecord = (overrides: Partial<Skill> = {}): Skill => ({
  userId: "local",
  name: "weekly-report",
  status: "draft",
  activeVersion: null,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
  ...overrides,
});

export const versionRecord = (overrides: Partial<SkillVersion> = {}): SkillVersion => ({
  userId: "local",
  skillName: "weekly-report",
  version: 1,
  gitSha: "a".repeat(40),
  toolCeiling: ["files_read", "shell"],
  evalScore: null,
  replay: null,
  promotedAt: null,
  createdAt: "2026-01-01T00:00:00.000Z",
  ...overrides,
});

export const injectionRecord = (overrides: Partial<SkillInjection> = {}): SkillInjection => ({
  userId: "local",
  turnId: "turn-1",
  traceId: "trace-1",
  skillName: "weekly-report",
  version: 1,
  similarity: 0.8,
  injectedAt: "2026-01-01T00:00:00.000Z",
  ...overrides,
});

export const replayReport: SkillReplayReport = {
  results: [{ test: "one", baselinePassed: false, withSkillPassed: true }],
  baselinePassed: 0,
  withSkillPassed: 1,
  regressions: 0,
  judge: { passed: true, reason: "clean" },
};

/** Behaviour every Skill repository must have. */
export function describeSkillRepository(
  name: string,
  create: () => Promise<ISkillRepository & ISkillInjectionRepository>,
): void {
  test(`${name}: a saved Skill is found for its owner only`, async () => {
    const repo = await create();
    await repo.save(skillRecord());

    expect(await repo.find("local", "weekly-report")).toEqual(skillRecord());
    expect(await repo.find("other", "weekly-report")).toBeNull();
    expect(await repo.find("local", "missing")).toBeNull();
  });

  test(`${name}: saving again replaces the status and active Version`, async () => {
    const repo = await create();
    await repo.save(skillRecord());
    await repo.save(
      skillRecord({ status: "active", activeVersion: 2, updatedAt: "2026-01-02T00:00:00.000Z" }),
    );

    expect(await repo.find("local", "weekly-report")).toEqual(
      skillRecord({ status: "active", activeVersion: 2, updatedAt: "2026-01-02T00:00:00.000Z" }),
    );
    expect(await repo.listByUser("local")).toHaveLength(1);
  });

  test(`${name}: Skills list oldest first for the owner only`, async () => {
    const repo = await create();
    await repo.save(skillRecord({ name: "b", createdAt: "2026-01-01T00:00:02.000Z" }));
    await repo.save(skillRecord({ name: "a", createdAt: "2026-01-01T00:00:01.000Z" }));
    await repo.save(skillRecord({ name: "x", userId: "other" }));

    expect((await repo.listByUser("local")).map((s) => s.name)).toEqual(["a", "b"]);
    expect((await repo.listByUser("other")).map((s) => s.name)).toEqual(["x"]);
  });

  test(`${name}: two users may each have a Skill of the same name`, async () => {
    const repo = await create();
    await repo.save(skillRecord());
    await repo.save(skillRecord({ userId: "other", status: "staged" }));

    expect((await repo.find("local", "weekly-report"))?.status).toBe("draft");
    expect((await repo.find("other", "weekly-report"))?.status).toBe("staged");
  });

  test(`${name}: Versions list oldest first with their ceiling and score, for the owner only`, async () => {
    const repo = await create();
    await repo.addVersion(versionRecord({ version: 2, evalScore: 0.8 }));
    await repo.addVersion(versionRecord({ version: 1 }));
    await repo.addVersion(versionRecord({ userId: "other", gitSha: "b".repeat(40) }));

    expect(await repo.listVersions("local", "weekly-report")).toEqual([
      versionRecord({ version: 1 }),
      versionRecord({ version: 2, evalScore: 0.8 }),
    ]);
    expect(await repo.listVersions("other", "weekly-report")).toHaveLength(1);
    expect(await repo.listVersions("local", "missing")).toEqual([]);
  });

  test(`${name}: replay results and score are stored on the Version for review`, async () => {
    const repo = await create();
    await repo.addVersion(versionRecord());
    await repo.addVersion(versionRecord({ version: 2 }));

    await repo.recordReplay("local", "weekly-report", 1, 1, replayReport);

    const [first, second] = await repo.listVersions("local", "weekly-report");
    expect(first).toEqual(versionRecord({ evalScore: 1, replay: replayReport }));
    expect(second).toEqual(versionRecord({ version: 2 }));
  });

  test(`${name}: replay results of an unknown or another user's Version are refused`, async () => {
    const repo = await create();
    await repo.addVersion(versionRecord());

    await expect(repo.recordReplay("local", "weekly-report", 9, 1, replayReport)).rejects.toThrow();
    await expect(repo.recordReplay("other", "weekly-report", 1, 1, replayReport)).rejects.toThrow();
    expect((await repo.listVersions("local", "weekly-report"))[0]?.replay).toBeNull();
  });

  test(`${name}: marking a Version promoted stamps only that Version of that user`, async () => {
    const repo = await create();
    await repo.addVersion(versionRecord());
    await repo.addVersion(versionRecord({ version: 2 }));

    await repo.markPromoted("local", "weekly-report", 2, "2026-02-02T00:00:00.000Z");

    const [first, second] = await repo.listVersions("local", "weekly-report");
    expect(first?.promotedAt).toBeNull();
    expect(second?.promotedAt).toBe("2026-02-02T00:00:00.000Z");
    await expect(repo.markPromoted("other", "weekly-report", 1, "t")).rejects.toThrow();
    await expect(repo.markPromoted("local", "weekly-report", 9, "t")).rejects.toThrow();
  });

  test(`${name}: a Version number is used once per Skill`, async () => {
    const repo = await create();
    await repo.addVersion(versionRecord());

    await expect(repo.addVersion(versionRecord({ gitSha: "c".repeat(40) }))).rejects.toThrow();
  });

  test(`${name}: a full forget removes the user's Skills and Versions and nobody else's`, async () => {
    const repo = await create();
    await repo.save(skillRecord());
    await repo.save(skillRecord({ name: "second" }));
    await repo.addVersion(versionRecord());
    await repo.save(skillRecord({ userId: "other" }));
    await repo.addVersion(versionRecord({ userId: "other" }));

    expect(await repo.deleteByUser("local")).toBe(2);

    expect(await repo.listByUser("local")).toEqual([]);
    expect(await repo.listVersions("local", "weekly-report")).toEqual([]);
    expect(await repo.listByUser("other")).toHaveLength(1);
    expect(await repo.listVersions("other", "weekly-report")).toHaveLength(1);
    expect(await repo.deleteByUser("local")).toBe(0);
  });

  test(`${name}: an injection is stored against its Turn, for the owner only`, async () => {
    const repo = await create();
    await repo.record(injectionRecord());
    await repo.record(injectionRecord({ userId: "other" }));

    expect(await repo.listByTurn("local", "turn-1")).toEqual([injectionRecord()]);
    expect(await repo.listByTurn("local", "turn-2")).toEqual([]);
    expect(await repo.listByTurn("other", "turn-1")).toHaveLength(1);
  });

  test(`${name}: a full forget removes the user's injections and nobody else's`, async () => {
    const repo = await create();
    await repo.record(injectionRecord());
    await repo.record(injectionRecord({ userId: "other" }));

    await repo.deleteByUser("local");

    expect(await repo.listByTurn("local", "turn-1")).toEqual([]);
    expect(await repo.listByTurn("other", "turn-1")).toHaveLength(1);
  });
}
