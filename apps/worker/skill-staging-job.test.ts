import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { DEFAULT_USER_RULES, loadMemoryWriteConfig, unattendedPolicy } from "@june/config";
import { fakeClock, fakeIds, fakePrompts, SKILL_STAGE_JOB, skillStageJobId } from "@june/core";
import type {
  Envelope,
  ILoopRunner,
  LoopEvent,
  Message,
  ModelMessage,
  Policy,
  ToolRule,
} from "@june/core";
import { FakeEmbedder, FakeModelGateway, type FakeStep } from "@june/gateway";
import { InMemorySpanExporter } from "@june/obs";
import { FakeSandboxFactory } from "@june/sandbox";
import {
  JuneDb,
  SqliteMessageRepository,
  SqliteSessionRepository,
  SqliteToolCallRepository,
  SqliteUserRepository,
} from "@june/store";

import { createWorker } from "./create-worker.ts";
import { createSkills } from "./skills.ts";

const USER = "local";
const T0 = Date.parse("2026-01-01T00:00:00.000Z");
const at = (seconds: number): string => new Date(T0 + seconds * 1000).toISOString();
const USAGE = {
  type: "usage",
  model: "small-fake",
  usage: { inputTokens: 1, outputTokens: 1 },
} as const;
const reply = (output: unknown): readonly FakeStep[] => [
  { type: "delta", text: JSON.stringify(output) },
  USAGE,
];
const BUDGETS = {
  maxSteps: 10,
  maxTokens: 10_000,
  maxCostUsd: 1,
  maxWallMs: 60_000,
  approvalTimeoutMs: 1000,
};
const MARK = "Summarise from the notes file.";

const dirs: string[] = [];
const dbs: JuneDb[] = [];
afterEach(() => {
  for (const db of dbs.splice(0)) db.close();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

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
const draft = (toolCeiling: string[]) => ({
  skill: {
    name: "summary",
    description: "Summarise notes.",
    toolCeiling,
    steps: [MARK, "Reply."],
    tests,
  },
});

/** Answers with the seeded notes only when the Skill is in context. */
class NotesLoop implements ILoopRunner {
  constructor(private readonly sandboxes: FakeSandboxFactory) {}
  public async *run(
    envelope: Envelope,
    context: readonly ModelMessage[],
    _policy: Policy,
  ): AsyncGenerator<LoopEvent> {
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

async function setup(
  minerReply: readonly FakeStep[],
  judgeReply: readonly FakeStep[],
  creatorGrant: readonly ToolRule[] = DEFAULT_USER_RULES,
) {
  const dir = mkdtempSync(join(tmpdir(), "june-skill-stage-job-"));
  dirs.push(dir);
  const db = JuneDb.open(":memory:");
  dbs.push(db);
  await new SqliteUserRepository(db).upsert(USER, at(0));
  await new SqliteSessionRepository(db).insert({
    id: "s1",
    userId: USER,
    channel: "api",
    createdAt: at(0),
  });
  const messages = new SqliteMessageRepository(db);
  const base = {
    sessionId: "s1",
    userId: USER,
    kind: "chat",
    redactions: [],
    partial: false,
    traceId: "t",
  } as const;
  for (const [n, seconds] of [
    [1, 0],
    [2, 10],
  ] as const) {
    await messages.insert({
      ...base,
      id: `u${n}`,
      role: "user",
      content: `question ${n}`,
      createdAt: at(seconds),
    } satisfies Message);
    await messages.insert({
      ...base,
      id: `a${n}`,
      role: "assistant",
      content: `answer ${n}`,
      createdAt: at(seconds + 1),
    } satisfies Message);
  }
  const toolCalls = new SqliteToolCallRepository(db);
  for (let i = 1; i <= 3; i += 1) {
    await toolCalls.insert({
      id: `c${i}`,
      userId: USER,
      sessionId: "s1",
      messageId: "u1",
      parentToolCallId: null,
      callId: `call${i}`,
      tool: "files.read",
      args: { path: "a" },
      verdict: "allow",
      ok: true,
      output: "ok",
      costUsd: 0,
      traceId: "t",
      createdAt: at(i),
    });
  }
  const skills = createSkills(db, join(dir, "skills"));
  const gateway = FakeModelGateway.steps([reply({}), minerReply, judgeReply]);
  const sandboxes = new FakeSandboxFactory();
  const worker = createWorker({
    ids: fakeIds(),
    db,
    exporter: new InMemorySpanExporter(),
    jobLeaseMs: 30_000,
    lockLeaseMs: 30_000,
    clock: fakeClock(T0 + 3_600_000),
    onError: () => {},
    skills,
    skillMining: { gateway, prompts: fakePrompts(), config: { minToolCalls: 3 } },
    skillStaging: {
      loop: new NotesLoop(sandboxes),
      sandboxes,
      gateway,
      prompts: fakePrompts(),
      unattendedPolicy: unattendedPolicy("scheduler", BUDGETS),
      creatorGrant,
    },
    reflection: {
      gateway,
      prompts: fakePrompts(),
      embedder: new FakeEmbedder(),
      wantedVersion: { model: "fake-embed", dim: 32 },
      writeConfig: loadMemoryWriteConfig({}),
      config: { windowTurns: 2, idleMs: 600_000 },
      rapportDelta: 0.02,
    },
  });
  return { worker, skills };
}

test("a mined draft reaches staged end to end: the miner queues one staging Job, which stages it for review", async () => {
  const { worker, skills } = await setup(
    reply(draft(["files.read"])),
    reply({ ok: true, reason: "clean" }),
  );

  await worker.reflection!.trigger.sweep();
  await worker.runner.drain();

  const job = await worker.queue.get(skillStageJobId(USER, "summary", 1));
  expect(job).toMatchObject({ kind: SKILL_STAGE_JOB, status: "done" });
  expect(await skills.repository.find(USER, "summary")).toMatchObject({
    status: "staged",
    activeVersion: null,
  });
  const [version] = await skills.repository.listVersions(USER, "summary");
  expect(version).toMatchObject({
    evalScore: 1,
    replay: { baselinePassed: 0, withSkillPassed: 2 },
  });
});

test("a draft whose ceiling exceeds the creator's Grant of the source Turns stays a draft", async () => {
  const { worker, skills } = await setup(
    reply(draft(["files.read"])),
    reply({ ok: true, reason: "clean" }),
    [],
  );

  await worker.reflection!.trigger.sweep();
  await worker.runner.drain();

  expect(await worker.queue.get(skillStageJobId(USER, "summary", 1))).toMatchObject({
    status: "done",
  });
  expect(await skills.repository.find(USER, "summary")).toMatchObject({ status: "draft" });
});
