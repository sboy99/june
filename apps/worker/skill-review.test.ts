import { afterEach, expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { fakeClock, fakeIds, SKILL_FORGET_JOB, SKILL_REVIEW_JOB } from "@june/core";
import type { SkillFiles, SkillForgetPayload, SkillReviewPayload, SkillStatus } from "@june/core";
import { InMemorySpanExporter } from "@june/obs";
import { JuneDb, SqliteUserRepository } from "@june/store";

import { createWorker } from "./create-worker.ts";
import { createSkills } from "./skills.ts";

const NOW = "2026-01-01T00:00:00.000Z";
const REPORT = {
  results: [],
  baselinePassed: 0,
  withSkillPassed: 2,
  regressions: 0,
  judge: { passed: true, reason: "clean" },
};

const dirs: string[] = [];
const dbs: JuneDb[] = [];
afterEach(() => {
  for (const db of dbs.splice(0)) db.close();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const files = (body: string): SkillFiles => ({
  "SKILL.md": `---\nname: s\n---\n${body}\n`,
  "tests/1.json": "{}",
});

async function setup() {
  const dir = mkdtempSync(join(tmpdir(), "june-skill-review-"));
  dirs.push(dir);
  const db = JuneDb.open(":memory:");
  dbs.push(db);
  for (const user of ["local", "other"]) await new SqliteUserRepository(db).upsert(user, NOW);
  const skills = createSkills(db, join(dir, "skills"));
  const worker = createWorker({
    clock: fakeClock(Date.now()),
    ids: fakeIds(),
    db,
    exporter: new InMemorySpanExporter(),
    jobLeaseMs: 30_000,
    lockLeaseMs: 30_000,
    onError: () => {},
    skills,
  });

  /** Writes one more Version of a Skill: a commit and its row, with the given eval score. */
  const addVersion = async (
    userId: string,
    name: string,
    body: string,
    evalScore: number,
    status: SkillStatus = "draft",
  ) => {
    const gitSha = await skills.store.commitVersion(userId, name, files(body));
    const existing = await skills.repository.find(userId, name);
    const version = (await skills.repository.listVersions(userId, name)).length + 1;
    await skills.repository.save(
      existing
        ? { ...existing, status }
        : { userId, name, status, activeVersion: null, createdAt: NOW, updatedAt: NOW },
    );
    await skills.repository.addVersion({
      userId,
      skillName: name,
      version,
      gitSha,
      toolCeiling: ["files.read"],
      evalScore,
      replay: REPORT,
      createdAt: NOW,
    });
  };
  const review = async (payload: SkillReviewPayload) => {
    await worker.queue.enqueue(SKILL_REVIEW_JOB, { payload });
    await worker.runner.drain();
  };
  return { skills, worker, addVersion, review, dir };
}

test("a staged Skill nobody answers is never promoted, however many jobs run", async () => {
  const { skills, worker, addVersion } = await setup();
  await addVersion("local", "s", "v1", 1, "staged");

  await worker.runner.drain();
  await worker.runner.drain();

  expect(await skills.repository.find("local", "s")).toMatchObject({
    status: "staged",
    activeVersion: null,
  });
});

test("promoting a staged Skill makes exactly that Version active", async () => {
  const { skills, addVersion, review } = await setup();
  await addVersion("local", "s", "v1", 1, "staged");

  await review({ userId: "local", name: "s", action: "promote" });

  expect(await skills.repository.find("local", "s")).toMatchObject({
    status: "active",
    activeVersion: 1,
  });
});

test("promoting a newer Version replaces the active one: only one is active", async () => {
  const { skills, addVersion, review } = await setup();
  await addVersion("local", "s", "v1", 1, "staged");
  await review({ userId: "local", name: "s", action: "promote" });
  await addVersion("local", "s", "v2", 0.5, "staged");

  await review({ userId: "local", name: "s", action: "promote" });

  expect(await skills.repository.find("local", "s")).toMatchObject({
    status: "active",
    activeVersion: 2,
  });
});

test("a draft cannot be promoted: staging must have passed first", async () => {
  const { skills, addVersion, review } = await setup();
  await addVersion("local", "s", "v1", 0, "draft");

  await review({ userId: "local", name: "s", action: "promote" });

  expect(await skills.repository.find("local", "s")).toMatchObject({
    status: "draft",
    activeVersion: null,
  });
});

test("rejecting a staged Skill that was never active deprecates it; one that was active stays active at its Version", async () => {
  const { skills, addVersion, review } = await setup();
  await addVersion("local", "fresh", "v1", 1, "staged");
  await addVersion("local", "old", "v1", 1, "staged");
  await review({ userId: "local", name: "old", action: "promote" });
  await addVersion("local", "old", "v2", 1, "staged");

  await review({ userId: "local", name: "fresh", action: "reject" });
  await review({ userId: "local", name: "old", action: "reject" });

  expect(await skills.repository.find("local", "fresh")).toMatchObject({
    status: "deprecated",
    activeVersion: null,
  });
  expect(await skills.repository.find("local", "old")).toMatchObject({
    status: "active",
    activeVersion: 1,
  });
});

test("a rollback restores the earlier Version's content and eval score as a new, active Version", async () => {
  const { skills, addVersion, review } = await setup();
  await addVersion("local", "s", "good body", 0.9, "staged");
  await review({ userId: "local", name: "s", action: "promote" });
  await addVersion("local", "s", "worse body", 0.4, "staged");
  await review({ userId: "local", name: "s", action: "promote" });

  await review({ userId: "local", name: "s", action: "rollback" });

  const versions = await skills.repository.listVersions("local", "s");
  expect(versions.map((v) => v.version)).toEqual([1, 2, 3]);
  expect(versions[2]).toMatchObject({ evalScore: 0.9, replay: REPORT });
  expect(versions[2]!.gitSha).not.toBe(versions[0]!.gitSha);
  expect(await skills.repository.find("local", "s")).toMatchObject({
    status: "active",
    activeVersion: 3,
  });
  expect(await skills.store.read("local", "s", versions[2]!.gitSha)).toEqual(files("good body"));
});

test("Rule 6: a rollback never activates a rejected Version or one nobody promoted", async () => {
  const { skills, addVersion, review } = await setup();
  await addVersion("local", "s", "good body", 0.9, "staged");
  await review({ userId: "local", name: "s", action: "promote" });
  await addVersion("local", "s", "rejected body", 0.5, "staged");
  await review({ userId: "local", name: "s", action: "reject" });
  await addVersion("local", "s", "draft body", 0, "draft");
  await addVersion("local", "s", "newer body", 0.8, "staged");
  await review({ userId: "local", name: "s", action: "promote" });

  await review({ userId: "local", name: "s", action: "rollback", version: 2 });
  await review({ userId: "local", name: "s", action: "rollback", version: 3 });

  expect(await skills.repository.find("local", "s")).toMatchObject({
    status: "active",
    activeVersion: 4,
  });
  expect(await skills.repository.listVersions("local", "s")).toHaveLength(4);
  expect(
    (await skills.repository.listVersions("local", "s")).map((v) => v.promotedAt !== null),
  ).toEqual([true, false, false, true]);
});

test("a deactivated Skill can be rolled back to a Version a person promoted, and the copy counts as promoted", async () => {
  const { skills, addVersion, review } = await setup();
  await addVersion("local", "s", "good body", 0.9, "staged");
  await review({ userId: "local", name: "s", action: "promote" });
  await review({ userId: "local", name: "s", action: "deactivate" });

  await review({ userId: "local", name: "s", action: "rollback" });

  const versions = await skills.repository.listVersions("local", "s");
  expect(await skills.repository.find("local", "s")).toMatchObject({
    status: "active",
    activeVersion: 2,
  });
  expect(versions[1]?.promotedAt).not.toBeNull();
});

test("Rule 1: a review of another user's Skill finds nothing and changes nothing", async () => {
  const { skills, addVersion, review } = await setup();
  await addVersion("other", "theirs", "v1", 1, "staged");

  await review({ userId: "local", name: "theirs", action: "promote" });

  expect(await skills.repository.find("other", "theirs")).toMatchObject({
    status: "staged",
    activeVersion: null,
  });
  expect(await skills.repository.find("local", "theirs")).toBeNull();
});

test("a full forget job removes the user's Skill rows and directory and leaves another user's", async () => {
  const { skills, worker, addVersion, dir } = await setup();
  await addVersion("local", "mine", "v1", 1, "staged");
  await addVersion("other", "theirs", "v1", 1, "staged");

  await worker.queue.enqueue(SKILL_FORGET_JOB, {
    payload: { userId: "local" } satisfies SkillForgetPayload,
  });
  await worker.runner.drain();

  expect(await skills.repository.listByUser("local")).toEqual([]);
  expect(existsSync(join(dir, "skills", "local"))).toBe(false);
  expect(await skills.repository.listByUser("other")).toHaveLength(1);
  expect(await skills.store.read("other", "theirs")).not.toBeNull();
});
