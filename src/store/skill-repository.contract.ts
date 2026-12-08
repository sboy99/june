import { expect, test } from "bun:test";
import type { ISkillRepository, Skill, SkillVersion } from "@june/core";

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
  createdAt: "2026-01-01T00:00:00.000Z",
  ...overrides,
});

/** Behaviour every Skill repository must have. */
export function describeSkillRepository(name: string, create: () => Promise<ISkillRepository>): void {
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
    await repo.save(skillRecord({ status: "active", activeVersion: 2, updatedAt: "2026-01-02T00:00:00.000Z" }));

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
}
