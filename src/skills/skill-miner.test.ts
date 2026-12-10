import { expect, test } from "bun:test";

import { fakeClock, fakePrompts, SKILL_MINE_JOB } from "@june/core";
import type {
  Chunk,
  Envelope,
  Feedback,
  GuardInput,
  GuardVerdict,
  IGuard,
  IModelGateway,
  ISkillRepository,
  ISkillStore,
  JobRecord,
  Message,
  ModelRequest,
  Skill,
  SkillFiles,
  SkillMinePayload,
  SkillVersion,
  ToolCallRecord,
} from "@june/core";

import { SkillDrafter } from "./skill-drafter.ts";
import { SkillMiner } from "./skill-miner.ts";

const T0 = Date.parse("2026-01-01T00:00:00.000Z");
const at = (seconds: number): string => new Date(T0 + seconds * 1000).toISOString();

const message = (
  id: string,
  role: Message["role"],
  seconds: number,
  userId = "local",
  sessionId = "s1",
): Message => ({
  id,
  sessionId,
  userId,
  role,
  kind: "chat",
  content: `${role} ${id}`,
  redactions: [],
  partial: false,
  traceId: "t",
  createdAt: at(seconds),
});

const toolCall = (
  turnId: string,
  n: number,
  overrides: Partial<ToolCallRecord> = {},
): ToolCallRecord => ({
  id: `${turnId}-c${n}`,
  userId: "local",
  sessionId: "s1",
  messageId: turnId,
  parentToolCallId: null,
  callId: `call${n}`,
  tool: n % 2 === 0 ? "write_file" : "read_file",
  args: { path: `f${n}.txt` },
  verdict: "allow",
  ok: true,
  output: "ok",
  costUsd: 0,
  traceId: "t",
  createdAt: at(n),
  ...overrides,
});

const test1 = {
  name: "one",
  prompt: "Do it",
  workspace: { "in.txt": "a" },
  assertions: [{ kind: "file_contains", path: "out.txt", text: "a" }],
};
const test2 = {
  name: "two",
  prompt: "Do it again",
  workspace: { "in.txt": "b" },
  assertions: [{ kind: "output_contains", text: "done" }],
};
const skill = (overrides: Record<string, unknown> = {}) => ({
  name: "weekly-report",
  description: "Build the weekly report from notes.",
  toolCeiling: ["read_file", "write_file"],
  steps: ["Read the notes.", "Write the report."],
  tests: [test1, test2],
  ...overrides,
});
const reply = (value: unknown): string => JSON.stringify(value);

class ScriptedGateway implements IModelGateway {
  requests: ModelRequest[] = [];
  constructor(private readonly replies: string[]) {}
  public async *stream(request: ModelRequest): AsyncGenerator<Chunk> {
    this.requests.push(request);
    yield {
      type: "delta",
      text: this.replies[Math.min(this.requests.length, this.replies.length) - 1]!,
    };
    yield { type: "usage", model: "small", usage: { inputTokens: 1, outputTokens: 1 } };
  }
}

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
  public async recordReplay() {
    throw new Error("unused");
  }
  public async listVersions(userId: string, name: string) {
    return this.versions.filter((v) => v.userId === userId && v.skillName === name);
  }
  public async deleteByUser() {
    return 0;
  }
}

class FakeStore implements ISkillStore {
  commits: { userId: string; name: string; files: SkillFiles }[] = [];
  public async commitVersion(userId: string, name: string, files: SkillFiles) {
    this.commits = [...this.commits, { userId, name, files }];
    return `sha${this.commits.length}`.padEnd(40, "0");
  }
  public async rollback(): Promise<string> {
    throw new Error("unused");
  }
  public async read(userId: string, name: string) {
    return this.commits.findLast((c) => c.userId === userId && c.name === name)?.files ?? null;
  }
  public async removeUser() {}
}

const SECRET = "sk-abcdefghijklmnopqrstuvwxyz0123";

/** A Gate 3 stand-in that denies content holding a secret, like the real pipeline's redaction. */
class FakeGate3 implements IGuard {
  inputs: GuardInput[] = [];
  public async check(input: GuardInput): Promise<GuardVerdict> {
    this.inputs = [...this.inputs, input];
    if (input.content.includes(SECRET))
      return {
        action: "redact",
        content: "[REDACTED]",
        redactions: [{ kind: "openai_key", count: 1 }],
      };
    return { action: "allow" };
  }
}

const CHAT = [
  message("u1", "user", 0),
  message("a1", "assistant", 1),
  message("u2", "user", 10),
  message("a2", "assistant", 11),
  message("other-u", "user", 12, "someone-else", "s9"),
  message("other-a", "assistant", 13, "someone-else", "s9"),
];

const PAYLOAD: SkillMinePayload = { userId: "local", turnIds: ["u1", "u2"], since: null };

const job = (payload: SkillMinePayload = PAYLOAD): JobRecord => ({
  id: "skills.mine:reflection.run:local:x",
  kind: SKILL_MINE_JOB,
  payload: JSON.stringify(payload),
  status: "running",
  attempts: 1,
  maxAttempts: 3,
  runAt: 0,
  leaseUntil: null,
  lastError: null,
});

const ENVELOPE: Envelope = {
  userId: "system",
  sessionId: "job:x",
  traceId: "trace",
  principal: "scheduler",
};

interface Options {
  readonly feedback?: Feedback[];
  readonly calls?: ToolCallRecord[];
  readonly minToolCalls?: number;
}

function setup(replies: string[], options: Options = {}) {
  const gateway = new ScriptedGateway(replies);
  const skills = new FakeSkills();
  const store = new FakeStore();
  const gate3 = new FakeGate3();
  const calls = options.calls ?? [1, 2, 3].map((n) => toolCall("u1", n));
  const listed: { userId: string; sessionId: string }[] = [];
  const miner = new SkillMiner({
    drafter: new SkillDrafter(gateway, fakePrompts()),
    messages: {
      listChatSince: async (userId) => CHAT.filter((m) => m.userId === userId),
      listUserIds: async () => ["local"],
    },
    feedback: { listSince: async () => options.feedback ?? [] },
    toolCalls: {
      listBySession: async (userId, sessionId) => {
        listed.push({ userId, sessionId });
        return calls.filter((c) => c.userId === userId && c.sessionId === sessionId);
      },
    },
    skills,
    store,
    gate3,
    config: { minToolCalls: options.minToolCalls ?? 3 },
    clock: fakeClock(T0),
  });
  return { miner, gateway, skills, store, gate3, listed };
}

const feedback = (turnId: string, kind: Feedback["kind"]): Feedback => ({
  id: `f-${turnId}`,
  userId: "local",
  turnId,
  kind,
  createdAt: at(5),
});

test("drafts a Skill from a multi-step Loop: SKILL.md with front matter, numbered steps and 2 test files, as a draft Version", async () => {
  const { miner, skills, store } = setup([reply({ skill: skill() })]);

  const outcomes = await miner.handle(job(), ENVELOPE);

  expect(outcomes).toEqual([
    { turnId: "u1", status: "written", name: "weekly-report", version: 1 },
  ]);
  const files = store.commits[0]!.files;
  expect(Object.keys(files).sort()).toEqual(["SKILL.md", "tests/1.json", "tests/2.json"]);
  expect(files["SKILL.md"]).toBe(
    [
      "---",
      "name: weekly-report",
      "description: Build the weekly report from notes.",
      'tool_ceiling: ["read_file","write_file"]',
      "---",
      "",
      "1. Read the notes.",
      "2. Write the report.",
      "",
    ].join("\n"),
  );
  expect(JSON.parse(files["tests/1.json"]!)).toEqual(test1);
  expect(await skills.find("local", "weekly-report")).toMatchObject({
    status: "draft",
    activeVersion: null,
  });
  expect(skills.versions[0]).toMatchObject({
    version: 1,
    toolCeiling: ["read_file", "write_file"],
    evalScore: null,
  });
});

test("a one-off task (fewer Tool calls than the minimum) never reaches the model", async () => {
  const { miner, gateway, store } = setup([reply({ skill: skill() })], {
    calls: [toolCall("u1", 1)],
  });

  const outcomes = await miner.handle(job(), ENVELOPE);

  expect(outcomes).toEqual([]);
  expect(gateway.requests).toHaveLength(0);
  expect(store.commits).toHaveLength(0);
});

test("the minimum Tool call count is config", async () => {
  const { miner, gateway } = setup([reply({ skill: null })], {
    minToolCalls: 2,
    calls: [toolCall("u1", 1), toolCall("u1", 2)],
  });

  await miner.handle(job(), ENVELOPE);

  expect(gateway.requests).toHaveLength(1);
});

test("a sub-agent's Tool calls do not count towards the minimum", async () => {
  const calls = [
    toolCall("u1", 1),
    toolCall("u1", 2),
    toolCall("u1", 3, { parentToolCallId: "u1-c1" }),
  ];
  const { miner, gateway } = setup([reply({ skill: skill() })], { calls });

  await miner.handle(job(), ENVELOPE);

  expect(gateway.requests).toHaveLength(0);
});

test("a model that sees no reusable procedure writes nothing", async () => {
  const { miner, store, skills } = setup([reply({ skill: null })]);

  const outcomes = await miner.handle(job(), ENVELOPE);

  expect(outcomes).toEqual([{ turnId: "u1", status: "none" }]);
  expect(store.commits).toHaveLength(0);
  expect(skills.skills).toHaveLength(0);
});

test.each([["correction"], ["thumbs_down"]] as const)(
  "a Loop with %s Feedback is never mined",
  async (kind) => {
    const { miner, gateway, store } = setup([reply({ skill: skill() })], {
      feedback: [feedback("u1", kind)],
    });

    const outcomes = await miner.handle(job(), ENVELOPE);

    expect(outcomes).toEqual([]);
    expect(gateway.requests).toHaveLength(0);
    expect(store.commits).toHaveLength(0);
  },
);

test("thumbs up and unrelated Feedback do not block mining", async () => {
  const { miner } = setup([reply({ skill: skill() })], {
    feedback: [feedback("u1", "thumbs_up"), feedback("u2", "correction")],
  });

  const outcomes = await miner.handle(job(), ENVELOPE);

  expect(outcomes.map((o) => o.status)).toEqual(["written"]);
});

test("a draft with fewer than 2 tests is aborted and nothing is written", async () => {
  const { miner, store, skills } = setup([reply({ skill: skill({ tests: [test1] }) })]);

  const outcomes = await miner.handle(job(), ENVELOPE);

  expect(outcomes).toEqual([{ turnId: "u1", status: "aborted", reason: "fewer than 2 tests" }]);
  expect(store.commits).toHaveLength(0);
  expect(skills.skills).toHaveLength(0);
});

test("a draft holding a secret is rejected by Gate 3 and never written", async () => {
  const leaky = skill({ steps: [`Call the API with ${SECRET}.`, "Save it."] });
  const { miner, store, skills, gate3 } = setup([reply({ skill: leaky })]);

  const outcomes = await miner.handle(job(), ENVELOPE);

  expect(outcomes).toEqual([
    { turnId: "u1", status: "rejected", reason: "Gate 3 did not allow the draft" },
  ]);
  expect(store.commits).toHaveLength(0);
  expect(skills.skills).toHaveLength(0);
  expect(gate3.inputs.every((i) => i.gate === 3 && i.envelope.userId === "local")).toBe(true);
});

test("Gate 3 also checks the tests", async () => {
  const leaky = skill({ tests: [test1, { ...test2, workspace: { ".env": `KEY=${SECRET}` } }] });
  const { miner, store } = setup([reply({ skill: leaky })]);

  const outcomes = await miner.handle(job(), ENVELOPE);

  expect(outcomes[0]!.status).toBe("rejected");
  expect(store.commits).toHaveLength(0);
});

test("a draft whose Tool ceiling names a tool the Loop never used is invalid and not written", async () => {
  const { miner, store } = setup([reply({ skill: skill({ toolCeiling: ["read_file", "bash"] }) })]);

  const outcomes = await miner.handle(job(), ENVELOPE);

  expect(outcomes[0]!.status).toBe("invalid");
  expect(store.commits).toHaveLength(0);
});

test("a name that is not a safe path segment is invalid", async () => {
  const { miner, store } = setup([reply({ skill: skill({ name: "../evil" }) })]);

  const outcomes = await miner.handle(job(), ENVELOPE);

  expect(outcomes[0]!.status).toBe("invalid");
  expect(store.commits).toHaveLength(0);
});

test("model output that is not JSON is invalid, not a failed job", async () => {
  const { miner } = setup(["not json"]);

  const outcomes = await miner.handle(job(), ENVELOPE);

  expect(outcomes).toEqual([{ turnId: "u1", status: "invalid", reason: "not JSON" }]);
});

test("a second draft of an existing Skill adds Version 2 and keeps its status; the same content again is skipped", async () => {
  const { miner, skills, store } = setup([
    reply({ skill: skill() }),
    reply({ skill: skill({ steps: ["Read.", "Write."] }) }),
    reply({ skill: skill({ steps: ["Read.", "Write."] }) }),
  ]);
  await miner.handle(job(), ENVELOPE);
  await skills.save({
    ...(await skills.find("local", "weekly-report"))!,
    status: "active",
    activeVersion: 1,
  });

  const second = await miner.handle(job(), ENVELOPE);
  const third = await miner.handle(job(), ENVELOPE);

  expect(second).toEqual([{ turnId: "u1", status: "written", name: "weekly-report", version: 2 }]);
  expect(third).toEqual([{ turnId: "u1", status: "duplicate", name: "weekly-report" }]);
  expect(await skills.find("local", "weekly-report")).toMatchObject({
    status: "active",
    activeVersion: 1,
  });
  expect(store.commits).toHaveLength(2);
});

test("Rule 1: it reads only the job user's Turns, Feedback and Tool calls", async () => {
  const { miner, gateway, listed } = setup([reply({ skill: null })]);

  await miner.handle(job(), ENVELOPE);

  expect(listed.every((l) => l.userId === "local")).toBe(true);
  const prompt = gateway.requests[0]!.messages.map((m) => m.content).join("\n");
  expect(prompt).not.toContain("other-u");
});

test("the transcript marks everything as untrusted", async () => {
  const { miner, gateway } = setup([reply({ skill: null })]);

  await miner.handle(job(), ENVELOPE);

  expect(gateway.requests[0]!.messages.map((m) => m.content).join("\n")).toContain(
    '<loop untrusted="true">',
  );
});
