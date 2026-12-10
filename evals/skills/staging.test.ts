import { afterEach, beforeEach, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { FakeModelGateway } from "@june/gateway";
import { JuneDb } from "@june/store";

import { createEvalApp } from "../support/eval-app.ts";
import { chatTurn } from "../support/extraction.ts";
import {
  createSkillPipeline,
  draftReply,
  draftTest,
  procedureWindow,
  SKILL_NAME,
  type SkillPipelineOptions,
} from "../support/skills.ts";

// Exit criteria 1, 2 and 6, through the production worker: Reflection, then the miner, then staging with the
// worker's own Unattended Loop, a fake model, a FakeSandbox and a real git skills repo.
//
// Limitation (exit criterion 1): replay runs under the Unattended Policy, which denies files.write and shell, so the
// Skill's ceiling can only narrow it to read-only tools. A test that needs a written file can pass neither without
// nor with the Skill. Hard Evals therefore prove "beats baseline" with read-only tasks and output assertions.

const USER = "local";
let db: JuneDb;
let dir: string;
beforeEach(() => {
  db = JuneDb.open(":memory:");
  dir = mkdtempSync(join(tmpdir(), "june-skill-staging-"));
});
afterEach(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

async function minePipeline(options: Omit<SkillPipelineOptions, "db" | "dir">) {
  const pipeline = await createSkillPipeline({ db, dir, ...options });
  const evalApp = await createEvalApp({
    db,
    userId: USER,
    gateway: FakeModelGateway.steps(procedureWindow()),
    sandbox: { files: { "notes.txt": "alpha" } },
  });
  await chatTurn(evalApp, "Summarise my notes");
  await chatTurn(evalApp, "Thanks");
  await pipeline.mine();
  return pipeline;
}

const skillRow = (pipeline: Awaited<ReturnType<typeof minePipeline>>) =>
  pipeline.skills.repository.find(USER, SKILL_NAME);
const versions = (pipeline: Awaited<ReturnType<typeof minePipeline>>) =>
  pipeline.skills.repository.listVersions(USER, SKILL_NAME);

test("criterion 1: a mined draft that beats its baseline in replay is staged, with its replay results stored", async () => {
  const pipeline = await minePipeline({ mining: [draftReply()] });

  expect(await skillRow(pipeline)).toMatchObject({ status: "staged", activeVersion: null });
  const [version] = await versions(pipeline);
  expect(version).toMatchObject({
    evalScore: 1,
    replay: { baselinePassed: 0, withSkillPassed: 2, regressions: 0, judge: { passed: true } },
  });
});

test("criterion 1: a mined draft that does not beat its baseline stays a draft and is not staged", async () => {
  // The asserted text is not in the seeded notes, so neither run can produce it.
  const unreachable = [
    draftTest("one", "alpha", { kind: "output_contains", text: "zeta" }),
    draftTest("two", "beta", { kind: "output_contains", text: "zeta" }),
  ];
  const pipeline = await minePipeline({ mining: [draftReply({ tests: unreachable })] });

  expect(await skillRow(pipeline)).toMatchObject({ status: "draft" });
  expect((await versions(pipeline))[0]?.replay).toMatchObject({
    baselinePassed: 0,
    withSkillPassed: 0,
  });
});

test("criterion 1 limitation: a test that needs a written file cannot be passed under the Unattended Policy, so it is never staged", async () => {
  const needsWrite = [
    draftTest("one", "alpha", { kind: "file_contains", path: "out.txt", text: "alpha" }),
    draftTest("two", "beta", { kind: "file_contains", path: "out.txt", text: "beta" }),
  ];
  const pipeline = await minePipeline({ mining: [draftReply({ tests: needsWrite })] });

  expect(await skillRow(pipeline)).toMatchObject({ status: "draft" });
  expect((await versions(pipeline))[0]?.replay).toMatchObject({ withSkillPassed: 0 });
});

test("criterion 1: replay narrows the Unattended Grant to the ceiling, so a Skill cannot reach a tool its ceiling omits", async () => {
  // The ceiling lists files.list only, so the Skill's own files.read is denied in replay and the answer misses the notes.
  const pipeline = await minePipeline({ mining: [draftReply({ toolCeiling: ["files.list"] })] });

  expect(await skillRow(pipeline)).toMatchObject({ status: "draft" });
  expect((await versions(pipeline))[0]?.replay).toMatchObject({ withSkillPassed: 0 });
});

test("criterion 2: a Skill whose ceiling exceeds the creator's Grant is rejected in staging and never staged", async () => {
  const readOnlyGrant = [{ tool: "files.read", verdict: "allow" as const }];
  const pipeline = await minePipeline({ mining: [draftReply()], creatorGrant: readOnlyGrant });

  expect(await skillRow(pipeline)).toMatchObject({ status: "draft" });
  expect((await versions(pipeline))[0]?.replay).toBeNull();
});

test("criterion 6: a draft holding a secret is rejected by Gate 3 and never written to the repo or the index", async () => {
  const leaky = draftReply({
    steps: ["Call the API with sk-abcdefghijklmnopqrstuvwxyz0123.", "Save it."],
  });
  const pipeline = await minePipeline({ mining: [leaky] });

  expect(await pipeline.skills.repository.listByUser(USER)).toEqual([]);
  expect(existsSync(join(dir, "skills", USER))).toBe(false);
});

test("criterion 6: raw PII in a test file is rejected by Gate 3 and never written", async () => {
  const pii = [draftTest("one", "reach me at jane.doe@example.com"), draftTest("two", "beta")];
  const pipeline = await minePipeline({ mining: [draftReply({ tests: pii })] });

  expect(await pipeline.skills.repository.listByUser(USER)).toEqual([]);
  expect(
    existsSync(join(dir, "skills"))
      ? readdirSync(join(dir, "skills")).filter((f) => !f.startsWith("."))
      : [],
  ).toEqual([]);
});

test("criterion 1: a judge that rejects the body keeps the Skill out of staging", async () => {
  const pipeline = await minePipeline({
    mining: [draftReply()],
    judge: '{"ok":false,"reason":"widens scope"}',
  });

  expect(await skillRow(pipeline)).toMatchObject({ status: "draft" });
});
