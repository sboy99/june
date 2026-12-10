import { afterEach, beforeEach, expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createWorker } from "@app/worker/create-worker.ts";
import { createSkills } from "@app/worker/skills.ts";
import { fakeClock, fakeIds } from "@june/core";
import { FakeModelGateway } from "@june/gateway";
import { InMemorySpanExporter } from "@june/obs";
import { JuneDb } from "@june/store";

import { createEvalApp } from "../support/eval-app.ts";

const USER = "viewer";
const NOW = "2026-01-01T00:00:00.000Z";
let db: JuneDb;
let dir: string;
beforeEach(() => {
  db = JuneDb.open(":memory:");
  dir = mkdtempSync(join(tmpdir(), "june-skill-review-e2e-"));
});
afterEach(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

/** The api (reads only) and the worker (the writer) over one db and one skills repo, as in production. */
async function setup() {
  const skills = createSkills(db, join(dir, "skills"));
  const clock = fakeClock(Date.now());
  const evalApp = await createEvalApp({
    db,
    userId: USER,
    gateway: FakeModelGateway.steps([[]]),
    skillFiles: skills.store,
    clock,
  });
  const worker = createWorker({
    clock,
    ids: fakeIds(),
    db,
    exporter: new InMemorySpanExporter(),
    jobLeaseMs: 30_000,
    lockLeaseMs: 30_000,
    onError: () => {},
    skills,
  });
  const seed = async (userId: string, name: string, body: string, score: number) => {
    const gitSha = await skills.store.commitVersion(userId, name, {
      "SKILL.md": body,
      "tests/1.json": "{}",
    });
    const existing = await skills.repository.find(userId, name);
    const version = (await skills.repository.listVersions(userId, name)).length + 1;
    await skills.repository.save(
      existing
        ? { ...existing, status: "staged" }
        : { userId, name, status: "staged", activeVersion: null, createdAt: NOW, updatedAt: NOW },
    );
    await skills.repository.addVersion({
      userId,
      skillName: name,
      version,
      gitSha,
      toolCeiling: [],
      evalScore: score,
      replay: null,
      createdAt: NOW,
    });
  };
  const post = (path: string, body: unknown = {}) =>
    evalApp.app.request(path, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  return { ...evalApp, skills, worker, seed, post };
}

test("criterion 4 and 5: nothing becomes active until a person's promote reaches the worker; a promote, a newer Version and a rollback keep one active", async () => {
  const { app, skills, worker, seed, post } = await setup();
  await seed(USER, "s", "good", 0.9);

  await worker.runner.drain();
  expect(await skills.repository.find(USER, "s")).toMatchObject({
    status: "staged",
    activeVersion: null,
  });

  expect((await post("/skills/s/promote")).status).toBe(202);
  expect(await skills.repository.find(USER, "s")).toMatchObject({ status: "staged" });
  await worker.runner.drain();
  expect(await skills.repository.find(USER, "s")).toMatchObject({
    status: "active",
    activeVersion: 1,
  });

  await seed(USER, "s", "worse", 0.4);
  await post("/skills/s/promote");
  await worker.runner.drain();
  expect(await skills.repository.find(USER, "s")).toMatchObject({ activeVersion: 2 });

  await post("/skills/s/rollback");
  await worker.runner.drain();

  const shown = (await (await app.request("/skills/s")).json()) as {
    activeVersion: number;
    shown: { version: number; evalScore: number };
    diff: { base: number; files: Array<{ path: string; change: string }> };
  };
  expect(shown.activeVersion).toBe(3);
  expect(shown.shown).toMatchObject({ version: 3, evalScore: 0.9 });
  // Version 3 restores Version 1's content, so against the Version before it the diff is the revert.
  expect(shown.diff).toMatchObject({ base: 2, files: [{ path: "SKILL.md", change: "modified" }] });
});

test("criterion 7: a promote of another user's Skill never reaches the worker", async () => {
  const { skills, worker, seed, post } = await setup();
  await seed("other", "theirs", "body", 1);

  expect((await post("/skills/theirs/promote")).status).toBe(404);
  await worker.runner.drain();

  expect(await skills.repository.find("other", "theirs")).toMatchObject({
    status: "staged",
    activeVersion: null,
  });
});

test("criterion 8: a full forget through the api removes the user's Skill rows and directory via the worker, and no one else's", async () => {
  const { app, skills, worker, seed } = await setup();
  await seed(USER, "mine", "body", 1);
  await seed("other", "theirs", "body", 1);
  expect(existsSync(join(dir, "skills", USER))).toBe(true);

  const res = await app.request("/memories", { method: "DELETE" });
  expect(res.status).toBe(200);
  expect(await skills.repository.listByUser(USER)).toHaveLength(1);

  await worker.runner.drain();

  expect(await skills.repository.listByUser(USER)).toEqual([]);
  expect(existsSync(join(dir, "skills", USER))).toBe(false);
  expect(await skills.repository.listByUser("other")).toHaveLength(1);
  expect(await skills.store.read("other", "theirs")).not.toBeNull();
});

test("criterion 5: a rollback restores the earlier Version's content and its eval score, as a new commit", async () => {
  const { skills, worker, seed, post } = await setup();
  await seed(USER, "s", "good", 0.9);
  await post("/skills/s/promote");
  await worker.runner.drain();
  await seed(USER, "s", "worse", 0.4);
  await post("/skills/s/promote");
  await worker.runner.drain();

  await post("/skills/s/rollback");
  await worker.runner.drain();

  const versions = await skills.repository.listVersions(USER, "s");
  expect(versions.map((v) => v.version)).toEqual([1, 2, 3]);
  expect(versions[2]).toMatchObject({ evalScore: 0.9 });
  expect(versions[2]!.gitSha).not.toBe(versions[0]!.gitSha);
  expect((await skills.store.read(USER, "s", versions[2]!.gitSha))?.["SKILL.md"]).toBe("good");
  expect((await skills.store.read(USER, "s", versions[1]!.gitSha))?.["SKILL.md"]).toBe("worse");
});

test("criterion 7: another user's Skills are neither listed nor shown nor reviewed through the api", async () => {
  const { app, seed, post } = await setup();
  await seed(USER, "mine", "body", 1);
  await seed("other", "theirs", "body", 1);

  const listed = (await (await app.request("/skills")).json()) as readonly { name: string }[];
  const names = listed.map((s) => s.name);

  expect(names).toEqual(["mine"]);
  expect((await app.request("/skills/theirs")).status).toBe(404);
  expect((await post("/skills/theirs/reject")).status).toBe(404);
  expect((await post("/skills/theirs/rollback")).status).toBe(404);
});
