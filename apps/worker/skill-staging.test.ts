import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { DEFAULT_USER_RULES, unattendedPolicy } from "@june/config";
import { fakeClock, fakeIds, fakePrompts } from "@june/core";
import type { Envelope, ILoopRunner, LoopEvent, ModelMessage, Policy } from "@june/core";
import { FakeModelGateway } from "@june/gateway";
import { FakeSandboxFactory } from "@june/sandbox";
import { JuneDb } from "@june/store";

import { createSkills, createSkillStager } from "./skills.ts";

const dirs: string[] = [];
const dbs: JuneDb[] = [];
afterEach(() => {
  for (const db of dbs.splice(0)) db.close();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const NOW = "2026-01-01T00:00:00.000Z";
const MARK = "Summarise from the notes file.";
const BUDGETS = {
  maxSteps: 10,
  maxTokens: 10_000,
  maxCostUsd: 1,
  maxWallMs: 60_000,
  approvalTimeoutMs: 1000,
};
const tests = [
  {
    name: "one",
    prompt: "Summarise a",
    workspace: { "a.txt": "alpha" },
    assertions: [{ kind: "output_contains", text: "alpha" }],
  },
  {
    name: "two",
    prompt: "Summarise b",
    workspace: { "b.txt": "beta" },
    assertions: [{ kind: "output_contains", text: "beta" }],
  },
];
const skillMd = (ceiling: string[]) =>
  [
    "---",
    "name: summary",
    "description: Summarise notes.",
    `tool_ceiling: ${JSON.stringify(ceiling)}`,
    "---",
    "",
    `1. ${MARK}`,
    "",
  ].join("\n");

/** Answers with the seeded notes only when the Skill is in context. */
class NotesLoop implements ILoopRunner {
  policies: Policy[] = [];
  constructor(private readonly sandboxes: FakeSandboxFactory) {}
  public async *run(
    envelope: Envelope,
    context: readonly ModelMessage[],
    policy: Policy,
  ): AsyncGenerator<LoopEvent> {
    this.policies.push(policy);
    const withSkill = context.some((m) => m.content.includes(MARK));
    const sandbox = this.sandboxes.sandbox(envelope.userId, envelope.sessionId);
    const a = await sandbox.readFile("a.txt").catch(() => "");
    const b = await sandbox.readFile("b.txt").catch(() => "");
    yield { type: "delta", text: withSkill ? `${a}${b}` : "unsure" };
    yield {
      type: "done",
      stopReason: "end",
      steps: 1,
      model: "fake",
      usage: { inputTokens: 0, outputTokens: 0 },
      costUsd: 0,
    };
  }
}

async function setup(ceiling: string[], judgeReply: string) {
  const dir = mkdtempSync(join(tmpdir(), "june-staging-"));
  dirs.push(dir);
  const db = JuneDb.open(":memory:");
  dbs.push(db);
  const skills = createSkills(db, join(dir, "skills"));
  const files = {
    "SKILL.md": skillMd(ceiling),
    "tests/1.json": JSON.stringify(tests[0]),
    "tests/2.json": JSON.stringify(tests[1]),
  };
  const gitSha = await skills.store.commitVersion("local", "summary", files);
  await skills.repository.save({
    userId: "local",
    name: "summary",
    status: "draft",
    activeVersion: null,
    createdAt: NOW,
    updatedAt: NOW,
  });
  await skills.repository.addVersion({
    userId: "local",
    skillName: "summary",
    version: 1,
    gitSha,
    toolCeiling: ceiling,
    evalScore: null,
    replay: null,
    createdAt: NOW,
  });
  const sandboxes = new FakeSandboxFactory();
  const loop = new NotesLoop(sandboxes);
  const gateway = new FakeModelGateway([
    { type: "delta", text: judgeReply },
    { type: "usage", model: "small", usage: { inputTokens: 1, outputTokens: 1 } },
  ]);
  const stager = createSkillStager(
    {
      loop,
      sandboxes,
      gateway,
      prompts: fakePrompts(),
      unattendedPolicy: unattendedPolicy("scheduler", BUDGETS),
    },
    skills,
    fakeClock(NOW),
    fakeIds(),
  );
  return { skills, loop, stager };
}

const creatorGrant = DEFAULT_USER_RULES;

test("a Skill is staged from the real store, and its replay results are readable afterwards", async () => {
  const { skills, stager } = await setup(["files.read"], '{"ok":true,"reason":"clean"}');

  const outcome = await stager.stage("local", "summary", { version: 1, creatorGrant });

  expect(outcome.status).toBe("staged");
  expect((await skills.repository.find("local", "summary"))?.status).toBe("staged");
  const [version] = await skills.repository.listVersions("local", "summary");
  expect(version).toMatchObject({
    evalScore: 1,
    replay: { baselinePassed: 0, withSkillPassed: 2, regressions: 0, judge: { passed: true } },
  });
});

test("replay never grants more than the Unattended Policy, even when the ceiling and the creator's Grant name shell", async () => {
  const { loop, stager } = await setup(["files.read", "shell"], '{"ok":true,"reason":"clean"}');

  await stager.stage("local", "summary", { version: 1, creatorGrant });

  expect(loop.policies).toHaveLength(4);
  for (const policy of loop.policies) {
    expect(policy.principal).toBe("scheduler");
    // shell stays denied: the Unattended deny wins over the ceiling's allow.
    expect(policy.grant.filter((r) => r.verdict !== "deny")).toEqual([
      { tool: "files.read", verdict: "allow" },
    ]);
    expect(policy.grant).toContainEqual({ tool: "shell", verdict: "deny" });
  }
});

test("a ceiling beyond the creator's Grant is rejected in staging and the Skill stays a draft", async () => {
  const { skills, stager } = await setup(
    ["files.read", "mcp.search"],
    '{"ok":true,"reason":"clean"}',
  );

  const outcome = await stager.stage("local", "summary", { version: 1, creatorGrant });

  expect(outcome.status).toBe("rejected");
  expect((await skills.repository.find("local", "summary"))?.status).toBe("draft");
});

test("a body the judge rejects is not staged", async () => {
  const { skills, stager } = await setup(
    ["files.read"],
    '{"ok":false,"reason":"contains a token"}',
  );

  const outcome = await stager.stage("local", "summary", { version: 1, creatorGrant });

  expect(outcome.status).toBe("rejected");
  expect((await skills.repository.find("local", "summary"))?.status).toBe("draft");
});
