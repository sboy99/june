import { expect, test } from "bun:test";

import { fakeClock, fakeIds, fakePrompts } from "@june/core";
import type {
  Envelope,
  ILoopRunner,
  ISandbox,
  ISandboxFactory,
  ISkillRepository,
  ISkillStore,
  LoopEvent,
  ModelMessage,
  Policy,
  Skill,
  SkillFiles,
  SkillJudgement,
  SkillReplayReport,
  SkillVersion,
  ToolRule,
} from "@june/core";

import { SkillStager } from "./skill-stager.ts";

const NOW = "2026-01-01T00:00:00.000Z";
const SKILL_MARK = "Use the report template.";

const test1 = {
  name: "one",
  prompt: "Build report A",
  workspace: { "notes/a.txt": "alpha" },
  assertions: [{ kind: "file_contains", path: "out.txt", text: "alpha" }],
};
const test2 = {
  name: "two",
  prompt: "Build report B",
  workspace: { "notes/b.txt": "beta" },
  assertions: [{ kind: "output_contains", text: "beta" }],
};

const skillMd = (ceiling: string[]): string =>
  [
    "---",
    "name: weekly-report",
    "description: Build the weekly report.",
    `tool_ceiling: ${JSON.stringify(ceiling)}`,
    "---",
    "",
    `1. ${SKILL_MARK}`,
    "",
  ].join("\n");

const filesFor = (
  tests: readonly unknown[] = [test1, test2],
  ceiling: string[] = ["files.read"],
): SkillFiles => ({
  "SKILL.md": skillMd(ceiling),
  ...Object.fromEntries(tests.map((t, i) => [`tests/${i + 1}.json`, JSON.stringify(t)])),
});

const GRANT: readonly ToolRule[] = [
  { tool: "files.read", verdict: "allow" },
  { tool: "files.write", verdict: "ask" },
  { tool: "shell", argsPattern: "sudo", verdict: "deny" },
  { tool: "shell", verdict: "ask" },
];

class FakeSkills implements ISkillRepository {
  skills: Skill[] = [];
  versions: SkillVersion[] = [];
  public async save(s: Skill) {
    this.skills = [...this.skills.filter((x) => !(x.userId === s.userId && x.name === s.name)), s];
  }
  public async find(userId: string, name: string) {
    return this.skills.find((s) => s.userId === userId && s.name === name) ?? null;
  }
  public async listByUser(userId: string) {
    return this.skills.filter((s) => s.userId === userId);
  }
  public async addVersion(v: SkillVersion) {
    this.versions = [...this.versions, v];
  }
  public async markPromoted() {
    throw new Error("unused");
  }
  public async recordReplay(
    userId: string,
    name: string,
    version: number,
    evalScore: number,
    replay: SkillReplayReport,
  ) {
    this.versions = this.versions.map((v) =>
      v.userId === userId && v.skillName === name && v.version === version
        ? { ...v, evalScore, replay }
        : v,
    );
  }
  public async listVersions(userId: string, name: string) {
    return this.versions.filter((v) => v.userId === userId && v.skillName === name);
  }
  public async deleteByUser() {
    return 0;
  }
}

class FakeStore implements ISkillStore {
  constructor(private readonly byUser: Record<string, SkillFiles>) {}
  public async commitVersion(): Promise<string> {
    throw new Error("staging never writes the repo");
  }
  public async rollback(): Promise<string> {
    throw new Error("staging never writes the repo");
  }
  public async read(userId: string) {
    return this.byUser[userId] ?? null;
  }
  public async removeUser() {}
}

class MemorySandbox implements ISandbox {
  readonly files = new Map<string, string>();
  disposed = false;
  public async exec() {
    return { exitCode: 127, stdout: "", stderr: "" };
  }
  public async readFile(path: string) {
    const content = this.files.get(path);
    if (content === undefined) throw new Error(`No such file: ${path}`);
    return content;
  }
  public async writeFile(path: string, content: string) {
    this.files.set(path, content);
  }
  public async listDir() {
    return [];
  }
  public async realPath(path: string) {
    return path;
  }
  public async dispose() {
    this.disposed = true;
  }
}

class MemorySandboxes implements ISandboxFactory {
  readonly made: { envelope: Envelope; sandbox: MemorySandbox }[] = [];
  public forSession(envelope: Envelope) {
    const sandbox = new MemorySandbox();
    this.made.push({ envelope, sandbox });
    return sandbox;
  }
}

interface LoopRun {
  readonly envelope: Envelope;
  readonly context: readonly ModelMessage[];
  readonly policy: Policy;
  readonly sandbox: MemorySandbox;
}

/** A loop that "does the task" per `behaviour`; it sees whether the Skill is in context. */
class ScriptedLoop implements ILoopRunner {
  readonly runs: LoopRun[] = [];
  constructor(
    private readonly sandboxes: MemorySandboxes,
    private readonly behaviour: (run: LoopRun, withSkill: boolean) => Promise<string>,
  ) {}
  public async *run(
    envelope: Envelope,
    context: readonly ModelMessage[],
    policy: Policy,
  ): AsyncGenerator<LoopEvent> {
    const sandbox = this.sandboxes.made.findLast(
      (m) => m.envelope.sessionId === envelope.sessionId,
    )!.sandbox;
    const run = { envelope, context, policy, sandbox };
    this.runs.push(run);
    const withSkill = context.some((m) => m.content.includes(SKILL_MARK));
    yield { type: "delta", text: await this.behaviour(run, withSkill) };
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

const PASS: SkillJudgement = { passed: true, reason: "clean" };
const UNATTENDED: Policy = {
  principal: "scheduler",
  grant: [
    { tool: "files.read", verdict: "allow" },
    { tool: "shell", verdict: "deny" },
  ],
  budgets: {
    maxSteps: 5,
    maxTokens: 1000,
    maxCostUsd: 1,
    maxWallMs: 1000,
    approvalTimeoutMs: 1000,
  },
};
/** Keeps a tool only when both sides have a whole-tool rule for it; deny wins. Enough for these tests. */
const intersect = (a: readonly ToolRule[], b: readonly ToolRule[]): readonly ToolRule[] =>
  a.filter((r) => b.some((o) => o.tool === r.tool && o.verdict !== "deny") && r.verdict !== "deny");

/** Baseline answers wrong; with the Skill the task is done. */
const skillHelps = async ({ sandbox }: LoopRun, withSkill: boolean): Promise<string> => {
  if (withSkill) {
    const seeded = [...sandbox.files.values()].join(" ");
    await sandbox.writeFile("/work/out.txt", seeded);
    return seeded;
  }
  return "no idea";
};

interface SetupOptions {
  readonly files?: SkillFiles;
  readonly ceiling?: string[];
  readonly judge?: SkillJudgement;
  readonly behaviour?: (run: LoopRun, withSkill: boolean) => Promise<string>;
}

async function setup(options: SetupOptions = {}) {
  const ceiling = options.ceiling ?? ["files.read"];
  const files = options.files ?? filesFor([test1, test2], ceiling);
  const skills = new FakeSkills();
  await skills.save({
    userId: "local",
    name: "weekly-report",
    status: "draft",
    activeVersion: null,
    createdAt: NOW,
    updatedAt: NOW,
  });
  await skills.addVersion({
    userId: "local",
    skillName: "weekly-report",
    version: 1,
    gitSha: "a".repeat(40),
    toolCeiling: ceiling,
    evalScore: null,
    replay: null,
    createdAt: NOW,
  });
  const sandboxes = new MemorySandboxes();
  const loop = new ScriptedLoop(sandboxes, options.behaviour ?? skillHelps);
  const judged: string[] = [];
  const stager = new SkillStager({
    ids: fakeIds(),
    prompts: fakePrompts(),
    skills,
    store: new FakeStore({ local: files }),
    loop,
    sandboxes,
    judge: {
      async check(body: string) {
        judged.push(body);
        return options.judge ?? PASS;
      },
    },
    unattendedPolicy: UNATTENDED,
    intersectGrants: intersect,
    clock: fakeClock(Date.parse(NOW)),
  });
  return { skills, loop, sandboxes, stager, judged };
}

test("a Skill that beats its baseline and regresses nothing is staged with its results stored", async () => {
  const { skills, stager } = await setup();

  const outcome = await stager.stage("local", "weekly-report", { version: 1, creatorGrant: GRANT });

  expect(outcome.status).toBe("staged");
  expect((await skills.find("local", "weekly-report"))?.status).toBe("staged");
  const [version] = await skills.listVersions("local", "weekly-report");
  expect(version?.evalScore).toBe(1);
  expect(version?.replay).toEqual({
    results: [
      { test: "one", baselinePassed: false, withSkillPassed: true },
      { test: "two", baselinePassed: false, withSkillPassed: true },
    ],
    baselinePassed: 0,
    withSkillPassed: 2,
    regressions: 0,
    judge: PASS,
  });
});

test("replay runs every test twice as an Unattended run in its own Sandbox, narrowed to the ceiling", async () => {
  const { loop, sandboxes, stager } = await setup();

  await stager.stage("local", "weekly-report", { version: 1, creatorGrant: GRANT });

  expect(loop.runs).toHaveLength(4);
  expect(loop.runs.map((r) => r.context.some((m) => m.content.includes(SKILL_MARK)))).toEqual([
    false,
    true,
    false,
    true,
  ]);
  for (const run of loop.runs) {
    expect(run.envelope.principal).toBe("scheduler");
    expect(run.envelope.userId).toBe("local");
    expect(run.policy.principal).toBe("scheduler");
    expect(run.policy.grant).toEqual([{ tool: "files.read", verdict: "allow" }]);
    expect(run.policy.budgets).toEqual(UNATTENDED.budgets);
  }
  const sessions = sandboxes.made.map((m) => m.envelope.sessionId);
  expect(new Set(sessions).size).toBe(4);
  expect(sandboxes.made.every((m) => m.sandbox.disposed)).toBe(true);
});

test("each run sees only its own seeded workspace under /work", async () => {
  const { sandboxes, stager } = await setup({ behaviour: async () => "done" });

  await stager.stage("local", "weekly-report", { version: 1, creatorGrant: GRANT });

  expect([...sandboxes.made[0]!.sandbox.files.entries()]).toEqual([["/work/notes/a.txt", "alpha"]]);
  expect([...sandboxes.made[2]!.sandbox.files.entries()]).toEqual([["/work/notes/b.txt", "beta"]]);
});

test("a Skill that does not pass more tests than the baseline is not staged", async () => {
  const { skills, stager, judged } = await setup({ behaviour: skillHelpsNever });

  const outcome = await stager.stage("local", "weekly-report", { version: 1, creatorGrant: GRANT });

  expect(outcome.status).toBe("not_staged");
  expect((await skills.find("local", "weekly-report"))?.status).toBe("draft");
  expect(judged).toEqual([]);
  expect((await skills.listVersions("local", "weekly-report"))[0]?.replay?.withSkillPassed).toBe(0);
});

async function skillHelpsNever(): Promise<string> {
  return "no idea";
}

test("a Skill that regresses any test is not staged even when it wins elsewhere", async () => {
  // Baseline passes test two; with the Skill test two fails while test one now passes.
  const behaviour = async ({ context, sandbox }: LoopRun, withSkill: boolean): Promise<string> => {
    const isOne = context.some((m) => m.content.includes("report A"));
    if (isOne) {
      if (withSkill) await sandbox.writeFile("/work/out.txt", "alpha");
      return "x";
    }
    return withSkill ? "x" : "beta";
  };
  const { skills, stager } = await setup({ behaviour });

  const outcome = await stager.stage("local", "weekly-report", { version: 1, creatorGrant: GRANT });

  expect(outcome).toMatchObject({ status: "not_staged" });
  expect((await skills.find("local", "weekly-report"))?.status).toBe("draft");
  expect((await skills.listVersions("local", "weekly-report"))[0]?.replay).toMatchObject({
    withSkillPassed: 1,
    baselinePassed: 1,
    regressions: 1,
  });
});

test("a Skill whose ceiling is not within its creator's Grant is rejected before any replay", async () => {
  const { skills, loop, stager } = await setup({ ceiling: ["files.read", "shell"] });
  const readOnly: readonly ToolRule[] = [
    { tool: "files.read", verdict: "allow" },
    { tool: "shell", verdict: "deny" },
  ];

  const outcome = await stager.stage("local", "weekly-report", {
    version: 1,
    creatorGrant: readOnly,
  });

  expect(outcome).toMatchObject({ status: "rejected", reason: expect.stringContaining("shell") });
  expect(loop.runs).toEqual([]);
  expect((await skills.find("local", "weekly-report"))?.status).toBe("draft");
});

test("a tool the creator's Grant does not mention is outside the ceiling", async () => {
  const { stager } = await setup({ ceiling: ["browser"] });

  const outcome = await stager.stage("local", "weekly-report", { version: 1, creatorGrant: GRANT });

  expect(outcome.status).toBe("rejected");
});

test("a ceiling tool the Grant only asks about is within the Grant", async () => {
  const { stager } = await setup({ ceiling: ["files.write"] });

  const outcome = await stager.stage("local", "weekly-report", { version: 1, creatorGrant: GRANT });

  expect(outcome.status).not.toBe("rejected");
});

test("the judge reads the body, and a rejected body is not staged but its replay is kept", async () => {
  const { skills, stager, judged } = await setup({
    judge: { passed: false, reason: "asks for shell" },
  });

  const outcome = await stager.stage("local", "weekly-report", { version: 1, creatorGrant: GRANT });

  expect(outcome).toMatchObject({
    status: "rejected",
    reason: expect.stringContaining("asks for shell"),
  });
  expect(judged).toHaveLength(1);
  expect(judged[0]).toContain(SKILL_MARK);
  expect((await skills.find("local", "weekly-report"))?.status).toBe("draft");
  expect((await skills.listVersions("local", "weekly-report"))[0]?.replay?.judge).toEqual({
    passed: false,
    reason: "asks for shell",
  });
});

test("a missing Skill or another user's Skill is not found", async () => {
  const { stager } = await setup();

  expect((await stager.stage("local", "missing", { version: 1, creatorGrant: GRANT })).status).toBe(
    "not_found",
  );
  expect(
    (await stager.stage("other", "weekly-report", { version: 1, creatorGrant: GRANT })).status,
  ).toBe("not_found");
});

test("a test seeding a path outside /work is refused before anything runs", async () => {
  const bad = { ...test1, workspace: { "../escape.txt": "x" } };
  const { loop, stager } = await setup({ files: filesFor([bad, test2]) });

  const outcome = await stager.stage("local", "weekly-report", { version: 1, creatorGrant: GRANT });

  expect(outcome.status).toBe("rejected");
  expect(loop.runs).toEqual([]);
});

test("it stages the Version the request names, not the newest one", async () => {
  const { skills, stager } = await setup();
  await skills.addVersion({
    userId: "local",
    skillName: "weekly-report",
    version: 2,
    gitSha: "a".repeat(40),
    toolCeiling: ["files.read"],
    evalScore: null,
    replay: null,
    createdAt: NOW,
  });

  const outcome = await stager.stage("local", "weekly-report", { version: 1, creatorGrant: GRANT });

  expect(outcome).toMatchObject({ status: "staged", version: 1 });
  const [first, second] = await skills.listVersions("local", "weekly-report");
  expect(first?.replay).not.toBeNull();
  expect(second?.replay).toBeNull();
});

test("a Version the Skill does not have is not found", async () => {
  const { stager } = await setup();

  expect(
    (await stager.stage("local", "weekly-report", { version: 9, creatorGrant: GRANT })).status,
  ).toBe("not_found");
});

test("a Version with fewer than 2 readable tests is rejected", async () => {
  const { stager } = await setup({ files: filesFor([test1]) });

  expect(
    (await stager.stage("local", "weekly-report", { version: 1, creatorGrant: GRANT })).status,
  ).toBe("rejected");
});
