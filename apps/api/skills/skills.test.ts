import { afterEach, beforeEach, expect, test } from "bun:test";

import { SKILL_REVIEW_JOB } from "@june/core";
import type { SkillFiles, SkillReplayReport, SkillStatus } from "@june/core";
import { FakeModelGateway } from "@june/gateway";
import { JuneDb, SqliteJobStore } from "@june/store";

import { createEvalApp } from "../../../evals/support/eval-app.ts";
import { diffFiles } from "./diff.ts";

const USER = "viewer";
const NOW = "2026-01-01T00:00:00.000Z";
const SHA = (n: number): string => String(n).repeat(40);
const REPORT: SkillReplayReport = {
  results: [{ test: "one", baselinePassed: false, withSkillPassed: true }],
  baselinePassed: 0,
  withSkillPassed: 1,
  regressions: 0,
  judge: { passed: true, reason: "clean" },
};

let db: JuneDb;
beforeEach(() => {
  db = JuneDb.open(":memory:");
});
afterEach(() => db.close());

async function setup(filesBySha: Readonly<Record<string, SkillFiles>> = {}) {
  const skillFiles = {
    read: async (_u: string, _n: string, sha?: string) => (sha ? (filesBySha[sha] ?? null) : null),
  };
  const evalApp = await createEvalApp({
    db,
    userId: USER,
    gateway: FakeModelGateway.steps([[]]),
    skillFiles,
  });
  const seed = async (
    userId: string,
    name: string,
    status: SkillStatus,
    versions: number,
    activeVersion: number | null = null,
    promoted: readonly number[] = Array.from({ length: versions }, (_, i) => i + 1),
  ) => {
    await evalApp.skillRepository.save({
      userId,
      name,
      status,
      activeVersion,
      createdAt: NOW,
      updatedAt: NOW,
    });
    for (let v = 1; v <= versions; v += 1) {
      await evalApp.skillRepository.addVersion({
        userId,
        skillName: name,
        version: v,
        gitSha: SHA(v),
        toolCeiling: ["files.read"],
        evalScore: v / 10,
        replay: REPORT,
        promotedAt: promoted.includes(v) ? NOW : null,
        createdAt: NOW,
      });
    }
  };
  const queued = async () => {
    const jobs = new SqliteJobStore(db);
    const out = [];
    for (
      let job = await jobs.claimNext(Date.now(), Date.now() + 1000);
      job;
      job = await jobs.claimNext(Date.now(), Date.now() + 1000)
    )
      out.push(job);
    return out;
  };
  return { ...evalApp, seed, queued };
}

const post = (
  app: { request: (p: string, i?: RequestInit) => Response | Promise<Response> },
  path: string,
  body: unknown = {},
) =>
  app.request(path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });

test("GET /skills lists the user's Skills with the newest Version's score, and only theirs", async () => {
  const { app, seed } = await setup();
  await seed(USER, "mine", "staged", 2);
  await seed("other", "theirs", "staged", 1);

  const res = await app.request("/skills");

  expect(res.status).toBe(200);
  expect(await res.json()).toEqual([
    {
      name: "mine",
      status: "staged",
      activeVersion: null,
      latestVersion: 2,
      evalScore: 0.2,
      updatedAt: NOW,
    },
  ]);
});

test("GET /skills?status=staged lists staged Skills only; a bad status is a 400", async () => {
  const { app, seed } = await setup();
  await seed(USER, "a", "staged", 1);
  await seed(USER, "b", "active", 1, 1);

  const staged = (await (await app.request("/skills?status=staged")).json()) as Array<{
    name: string;
  }>;

  expect(staged.map((s) => s.name)).toEqual(["a"]);
  expect((await app.request("/skills?status=bogus")).status).toBe(400);
});

test("GET /skills/:name shows the replay results and the diff of the newest Version against the active one", async () => {
  const { app, seed } = await setup({
    [SHA(1)]: { "SKILL.md": "one\ntwo" },
    [SHA(2)]: { "SKILL.md": "one\nthree", "tests/1.json": "{}" },
  });
  await seed(USER, "s", "staged", 2, 1);

  const res = await app.request("/skills/s");

  expect(res.status).toBe(200);
  expect(await res.json()).toMatchObject({
    name: "s",
    status: "staged",
    activeVersion: 1,
    shown: { version: 2, toolCeiling: ["files.read"], evalScore: 0.2, replay: REPORT },
    diff: {
      base: 1,
      files: [
        { path: "SKILL.md", change: "modified", patch: " one\n-two\n+three" },
        { path: "tests/1.json", change: "added", patch: "+{}" },
      ],
    },
  });
});

test("GET /skills/:name?version= shows an older Version; an unknown one is a 404", async () => {
  const { app, seed } = await setup({ [SHA(1)]: { "SKILL.md": "one" } });
  await seed(USER, "s", "active", 2, 2);

  const older = await app.request("/skills/s?version=1");
  const missing = await app.request("/skills/s?version=9");

  expect(((await older.json()) as { shown: { version: number } }).shown.version).toBe(1);
  expect(missing.status).toBe(404);
});

test("Rule 1: another user's Skill is a 404 to show and to promote, and nothing is queued", async () => {
  const { app, seed, queued } = await setup();
  await seed("other", "theirs", "staged", 1);

  const shown = await app.request("/skills/theirs");
  const promoted = await post(app, "/skills/theirs/promote");

  expect(shown.status).toBe(404);
  expect(promoted.status).toBe(404);
  expect(await queued()).toEqual([]);
});

test("promote, reject and rollback queue a worker job and write nothing themselves", async () => {
  const { app, seed, queued, skillRepository } = await setup();
  await seed(USER, "a", "staged", 1);
  await seed(USER, "b", "staged", 1);
  await seed(USER, "c", "active", 2, 2);

  const responses = [
    await post(app, "/skills/a/promote"),
    await post(app, "/skills/b/reject"),
    await post(app, "/skills/c/rollback", { version: 1 }),
  ];

  expect(responses.map((r) => r.status)).toEqual([202, 202, 202]);
  const jobs = await queued();
  expect(jobs.map((j) => [j.kind, JSON.parse(j.payload)])).toEqual([
    [SKILL_REVIEW_JOB, { userId: USER, name: "a", action: "promote" }],
    [SKILL_REVIEW_JOB, { userId: USER, name: "b", action: "reject" }],
    [SKILL_REVIEW_JOB, { userId: USER, name: "c", action: "rollback", version: 1 }],
  ]);
  expect(await skillRepository.find(USER, "a")).toMatchObject({
    status: "staged",
    activeVersion: null,
  });
});

test("an action the Skill's state does not allow is a 409 and queues nothing", async () => {
  const { app, seed, queued } = await setup();
  await seed(USER, "draft", "draft", 1);
  await seed(USER, "fresh", "staged", 1);

  const promoteDraft = await post(app, "/skills/draft/promote");
  const rollbackFresh = await post(app, "/skills/fresh/rollback");

  expect([promoteDraft.status, rollbackFresh.status]).toEqual([409, 409]);
  expect(await queued()).toEqual([]);
});

test("a rollback to a Version nobody promoted is a 409 and queues nothing", async () => {
  const { app, seed, queued } = await setup();
  await seed(USER, "s", "active", 3, 3, [1, 3]);

  const draftOrRejected = await post(app, "/skills/s/rollback", { version: 2 });
  const toPromoted = await post(app, "/skills/s/rollback", { version: 1 });

  expect([draftOrRejected.status, toPromoted.status]).toEqual([409, 202]);
  expect(await queued()).toHaveLength(1);
});

test("a bad Skill name or version is a 400", async () => {
  const { app, seed } = await setup();
  await seed(USER, "s", "staged", 1);

  expect((await app.request("/skills/..%2Fetc")).status).toBe(400);
  expect((await post(app, "/skills/s/promote", { version: "x" })).status).toBe(400);
});

test("diffFiles leaves unchanged files out and marks added, removed and modified ones", () => {
  const diff = diffFiles({ a: "1", b: "2", c: "3" }, { a: "1", b: "two", d: "4" });

  expect(diff).toEqual([
    { path: "b", change: "modified", patch: "-2\n+two" },
    { path: "c", change: "removed", patch: "-3" },
    { path: "d", change: "added", patch: "+4" },
  ]);
});
