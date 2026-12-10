import { TEST_WINDOW } from "@app/api/shared/test-loop.ts";
import { createWorker } from "@app/worker/create-worker.ts";
import { RunLoopFactory, type RunsDeps } from "@app/worker/runs.ts";
import { createSkills } from "@app/worker/skills.ts";
import {
  DEFAULT_AFFECT_CONFIG,
  defaultUserPolicy,
  loadMemoryWriteConfig,
  loadRecallConfig,
  loadSkillMinerConfig,
  unattendedPolicy,
} from "@june/config";
import { SoulProvider } from "@june/context";
import {
  type Budgets,
  type Chunk,
  fakeClock,
  fakePrompts,
  type IModelGateway,
  type ModelMessage,
  type ModelRequest,
  type Policy,
  type ToolRule,
} from "@june/core";
import { InProcessEventBus } from "@june/events";
import { FakeEmbedder, FakeModelGateway, type FakeStep } from "@june/gateway";
import { InMemorySpanExporter, Tracer } from "@june/obs";
import { SystemClock, UlidGenerator } from "@june/platform";
import { FakeSandboxFactory } from "@june/sandbox";
import { type JuneDb, SqliteAuditLog } from "@june/store";

import { EVAL_EMBEDDING_VERSION } from "./eval-app.ts";

const HOUR_MS = 3_600_000;
const MINUTE_MS = 60_000;
const BUDGETS: Budgets = {
  maxSteps: 12,
  maxTokens: 60_000,
  maxCostUsd: 0.5,
  maxWallMs: 120_000,
  approvalTimeoutMs: 300_000,
};
const USAGE = { type: "usage", model: "fake", usage: { inputTokens: 1, outputTokens: 1 } } as const;

/** The line the Skill body carries; the replay model recognises the Skill by it. */
export const SKILL_MARK = "Read notes.txt, then answer with what it says.";
export const SKILL_NAME = "notes-summary";
export const JUDGE_CLEAN = '{"ok":true,"reason":"clean"}';

export const call = (
  callId: string,
  toolName: string,
  args: Record<string, unknown>,
): readonly FakeStep[] => [{ type: "tool_call", callId, toolName, args }, USAGE];
export const say = (text: string): readonly FakeStep[] => [{ type: "delta", text }, USAGE];
const jsonStep = (value: unknown): readonly FakeStep[] => say(JSON.stringify(value));

/** The 3 Tool calls and the reply of one multi-step Loop a miner can learn from. */
export const procedureTurn = (): readonly (readonly FakeStep[])[] => [
  call("c1", "files.read", { path: "notes.txt" }),
  call("c2", "files.read", { path: "notes.txt" }),
  call("c3", "files.list", { path: "." }),
  say("Summary done"),
];

/** The Turns of one Reflection Window: the procedure, then a plain reply. */
export const procedureWindow = (): readonly (readonly FakeStep[])[] => [
  ...procedureTurn(),
  say("You are welcome"),
];

export const draftTest = (
  name: string,
  seed: string,
  assertion: Record<string, unknown> = { kind: "output_contains", text: seed },
) => ({
  name,
  prompt: "Summarise my notes",
  workspace: { "notes.txt": seed },
  assertions: [assertion],
});

/** A small-model reply drafting one Skill; `overrides` replaces fields of the draft. */
export const draftReply = (overrides: Record<string, unknown> = {}): readonly FakeStep[] =>
  jsonStep({
    skill: {
      name: SKILL_NAME,
      description: "Summarise my notes",
      toolCeiling: ["files.read", "files.list"],
      steps: [SKILL_MARK, "Keep it short."],
      tests: [draftTest("alpha", "alpha"), draftTest("beta", "beta")],
      ...overrides,
    },
  });

/**
 * Replay model: with the Skill in context it reads `notes.txt` and answers with the result; without it
 * it cannot know. If Gate 2 denies the read, the answer lacks the notes, so the test fails.
 */
export class NotesReplayGateway implements IModelGateway {
  public async *stream(request: ModelRequest): AsyncGenerator<Chunk> {
    const messages: readonly ModelMessage[] = request.messages;
    const withSkill = messages.some((m) => m.role === "system" && m.content.includes(SKILL_MARK));
    const last = messages.at(-1);
    if (!withSkill) yield { type: "delta", text: "unsure" };
    else if (last?.role === "tool") yield { type: "delta", text: last.content };
    else
      yield {
        type: "tool_call",
        callId: "r1",
        toolName: "files.read",
        args: { path: "notes.txt" },
      };
    yield USAGE;
  }
}

const isGateway = (value: IModelGateway | readonly unknown[]): value is IModelGateway =>
  !Array.isArray(value);

export interface SkillPipelineOptions {
  readonly db: JuneDb;
  readonly dir: string;
  /** The Grant the mined Turns ran under; staging checks the Skill's ceiling against it. Defaults to the user Policy's. */
  readonly creatorGrant?: readonly ToolRule[];
  /** The small Tier's replies for the miner, one per candidate Loop; or a real gateway for live Evals. */
  readonly mining: IModelGateway | readonly (readonly FakeStep[])[];
  /** The judge's reply (JSON text), or a real gateway for live Evals. */
  readonly judge?: string | IModelGateway;
  /** Plays the replay Loop's model. Defaults to `NotesReplayGateway`. */
  readonly replay?: IModelGateway;
}

/**
 * The production worker wiring for Skills: Reflection, then the miner, then staging with the worker's own
 * Unattended Loop over a FakeSandboxFactory, all over the eval database and a real git skills repo.
 */
export async function createSkillPipeline({
  db,
  dir,
  creatorGrant,
  mining,
  judge = JUDGE_CLEAN,
  replay = new NotesReplayGateway(),
}: SkillPipelineOptions) {
  const skills = createSkills(db, `${dir}/skills`);
  const sandboxes = new FakeSandboxFactory({});
  const userPolicy: Policy = defaultUserPolicy(BUDGETS);
  const scheduler = unattendedPolicy("scheduler", BUDGETS);
  const runsDeps: RunsDeps = {
    gateway: replay,
    embedder: new FakeEmbedder(),
    soul: await SoulProvider.load("soul", async () => "soul"),
    recall: loadRecallConfig({}),
    window: TEST_WINDOW,
    inputMaxChars: 8000,
    sandboxes,
    policies: { user: userPolicy, scheduler, subagent: unattendedPolicy("subagent", BUDGETS) },
    outputMaxChars: 8192,
    prices: {},
    warn: () => {},
  };
  const exporter = new InMemorySpanExporter();
  const clock = fakeClock(new SystemClock().now().getTime() + HOUR_MS);
  const ids = new UlidGenerator(clock);
  const loop = new RunLoopFactory(runsDeps, {
    audit: new SqliteAuditLog(db),
    events: new InProcessEventBus(),
    tracer: new Tracer(exporter, clock),
    clock,
    ids,
  }).create();
  const worker = createWorker({
    db,
    exporter,
    jobLeaseMs: 30_000,
    lockLeaseMs: 30_000,
    clock,
    ids,
    onError: () => {},
    skills,
    reflection: {
      gateway: FakeModelGateway.steps([jsonStep({})]),
      prompts: fakePrompts(),
      embedder: new FakeEmbedder(),
      wantedVersion: EVAL_EMBEDDING_VERSION,
      writeConfig: loadMemoryWriteConfig({}),
      config: { windowTurns: 2, idleMs: 10 * MINUTE_MS },
      rapportDelta: DEFAULT_AFFECT_CONFIG.rapportDelta,
    },
    skillMining: {
      gateway: isGateway(mining) ? mining : FakeModelGateway.steps(mining),
      prompts: fakePrompts(),
      config: loadSkillMinerConfig({}),
    },
    skillStaging: {
      loop,
      sandboxes,
      prompts: fakePrompts(),
      gateway: typeof judge === "string" ? new FakeModelGateway(say(judge)) : judge,
      unattendedPolicy: scheduler,
      creatorGrant: creatorGrant ?? userPolicy.grant,
    },
  });
  /** Reflection (its Window is 2 Turns), then the miner it queues, then staging. */
  const mine = async (): Promise<void> => {
    await worker.reflection!.trigger.sweep();
    await worker.runner.drain();
  };
  return { skills, worker, mine, scheduler, sandboxes };
}
