import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { loadMemoryWriteConfig } from "@june/config";
import { fakeClock, fakeIds, fakePrompts, SKILL_MINE_JOB, skillMineJobId } from "@june/core";
import type { Message } from "@june/core";
import { FakeEmbedder, FakeModelGateway, type FakeStep } from "@june/gateway";
import { InMemorySpanExporter } from "@june/obs";
import { reflectionJobId } from "@june/reflection";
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

const dirs: string[] = [];
const dbs: JuneDb[] = [];
afterEach(() => {
  for (const db of dbs.splice(0)) db.close();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const tests = [
  {
    name: "one",
    prompt: "Do it",
    workspace: { "in.txt": "a" },
    assertions: [{ kind: "file_exists", path: "out.txt" }],
  },
  {
    name: "two",
    prompt: "Again",
    workspace: { "in.txt": "b" },
    assertions: [{ kind: "output_contains", text: "done" }],
  },
];
const draft = (overrides: Record<string, unknown> = {}) => ({
  skill: {
    name: "weekly-report",
    description: "Build the weekly report.",
    toolCeiling: ["read_file"],
    steps: ["Read.", "Write."],
    tests,
    ...overrides,
  },
});

async function setup(minerReply: readonly FakeStep[], toolCallCount = 3) {
  const dir = mkdtempSync(join(tmpdir(), "june-skill-mining-"));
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
  const toolCalls = new SqliteToolCallRepository(db);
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
  for (let i = 1; i <= toolCallCount; i += 1) {
    await toolCalls.insert({
      id: `c${i}`,
      userId: USER,
      sessionId: "s1",
      messageId: "u1",
      parentToolCallId: null,
      callId: `call${i}`,
      tool: "read_file",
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
  const gateway = FakeModelGateway.steps([reply({}), minerReply]);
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
  return { worker, skills, gateway };
}

test("a finished Reflection enqueues one miner Job under a derived id, and the Job drafts a Skill", async () => {
  const { worker, skills } = await setup(reply(draft()));

  await worker.reflection!.trigger.sweep();
  await worker.runner.drain();

  const reflectionId = await reflectionJobId(USER, ["u1", "u2"]);
  const mine = await worker.queue.get(skillMineJobId(reflectionId));
  expect(mine).toMatchObject({ kind: SKILL_MINE_JOB, status: "done" });
  expect(await skills.repository.find(USER, "weekly-report")).toMatchObject({ status: "draft" });
  const files = await skills.store.read(USER, "weekly-report");
  expect(Object.keys(files!).sort()).toEqual(["SKILL.md", "tests/1.json", "tests/2.json"]);
});

test("a draft holding a secret is rejected by the real Gate 3 and never written", async () => {
  const leaky = draft({ steps: ["Call with sk-abcdefghijklmnopqrstuvwxyz0123.", "Write."] });
  const { worker, skills } = await setup(reply(leaky));

  await worker.reflection!.trigger.sweep();
  await worker.runner.drain();

  expect(await skills.repository.listByUser(USER)).toEqual([]);
  expect(await skills.store.read(USER, "weekly-report")).toBeNull();
});

test("a one-off task writes no draft and the model is asked only by Reflection", async () => {
  const { worker, skills, gateway } = await setup(reply(draft()), 1);

  await worker.reflection!.trigger.sweep();
  await worker.runner.drain();

  expect(await skills.repository.listByUser(USER)).toEqual([]);
  expect(gateway.calls).toHaveLength(1);
});
