import { ApprovalPause } from "@june/approvals";
import { defaultUserPolicy, type TierWindow, unattendedPolicy } from "@june/config";
import type { ContextBuilderDeps } from "@june/context";
import { fakeClock, fakeIds, fakePrompts } from "@june/core";
import type {
  Budgets,
  ContextWindow,
  IApprovalRepository,
  IAuditLog,
  IClock,
  IIdGenerator,
  ILoopRunner,
  IModelGateway,
  IScheduleRepository,
  ITool,
  IToolCallRepository,
  IToolMatcher,
  IToolOffer,
  ITracer,
  ModelPriceTable,
  Policy,
} from "@june/core";
import { InProcessEventBus } from "@june/events";
import { narrowToCeiling } from "@june/guard";
import { FakeSandboxFactory, type FakeSandboxOptions } from "@june/sandbox";
import { InMemoryApprovalRepository, InMemoryToolCallRepository } from "@june/store";

import { createLoop, type LoopDeps } from "./loop.ts";

const TEST_BUDGETS: Budgets = {
  maxSteps: 12,
  maxTokens: 60_000,
  maxCostUsd: 0.5,
  maxWallMs: 120_000,
  approvalTimeoutMs: 300_000,
};
const TEST_OUTPUT_MAX_CHARS = 8192;
/** The window tests and hard Evals budget against unless they set their own: an unlisted model's default and reserve. */
export const TEST_WINDOW: TierWindow = {
  windowTokens: 32_000,
  reserveTokens: 4000,
  variable: "JUNE_LLM_WINDOW_TOKENS_MAIN",
};

export interface TestLoopOptions {
  readonly gateway: IModelGateway;
  readonly audit: IAuditLog;
  readonly tracer: ITracer;
  readonly sandbox?: FakeSandboxOptions;
  readonly outputMaxChars?: number;
  readonly toolCalls?: IToolCallRepository;
  readonly approvalRepository?: IApprovalRepository;
  readonly budgets?: Budgets;
  readonly prices?: ModelPriceTable;
  readonly warn?: (message: string) => void;
  /** The `main` Tier window; defaults to `TEST_WINDOW`. */
  readonly window?: ContextWindow;
  readonly clock?: IClock;
  readonly ids?: IIdGenerator;
  readonly extraTools?: readonly ITool[];
  /** Turns on `cronjob` over these Schedules. */
  readonly schedules?: IScheduleRepository;
  /** Turns on `skill_manage`. */
  readonly skillManage?: LoopDeps["skillManage"];
  /** Replaces the default user Policy. */
  readonly policy?: Policy;
  /** Replaces the sub-agent Policy (default: `unattendedPolicy("subagent", ...)`). */
  readonly subagentPolicy?: Policy;
  readonly metrics?: LoopDeps["metrics"];
  /** Turns on toolset selection. */
  readonly toolsets?: LoopDeps["toolsets"];
}

export interface TestLoop {
  readonly loop: ILoopRunner & IToolOffer & IToolMatcher;
  readonly policy: Policy;
  readonly toolCalls: IToolCallRepository;
  readonly sandboxes: FakeSandboxFactory;
  readonly approvals: ApprovalPause;
  readonly clock: IClock;
  readonly ids: IIdGenerator;
}

/**
 * The production Loop (`createLoop`) over a FakeSandbox, the default user Policy, in-memory
 * tool call rows and a real ApprovalPause. For tests and hard Evals only.
 */
export function createTestLoop({
  gateway,
  audit,
  tracer,
  sandbox,
  outputMaxChars,
  toolCalls,
  approvalRepository,
  budgets,
  prices,
  warn,
  window = TEST_WINDOW,
  clock = fakeClock(),
  ids = fakeIds(),
  extraTools,
  policy: policyOverride,
  subagentPolicy,
  schedules,
  skillManage,
  metrics,
  toolsets,
}: TestLoopOptions): TestLoop {
  const policy = policyOverride ?? defaultUserPolicy(budgets ?? TEST_BUDGETS);
  const sandboxes = new FakeSandboxFactory(sandbox);
  const events = new InProcessEventBus();
  const approvals = new ApprovalPause(
    approvalRepository ?? new InMemoryApprovalRepository(),
    audit,
    events,
    clock,
    ids,
  );
  const rows = toolCalls ?? new InMemoryToolCallRepository();
  const loop = createLoop({
    gateway,
    sandboxes,
    audit,
    events,
    tracer,
    approvals,
    policies: {
      user: policy,
      subagent: subagentPolicy ?? unattendedPolicy("subagent", policy.budgets),
    },
    delegation: { toolCalls: rows, prompts: fakePrompts() },
    ...(schedules ? { schedules } : {}),
    ...(skillManage ? { skillManage } : {}),
    outputMaxChars: outputMaxChars ?? TEST_OUTPUT_MAX_CHARS,
    prices: prices ?? {},
    warn: warn ?? (() => {}),
    window,
    clock,
    ids,
    ...(extraTools ? { extraTools } : {}),
    ...(metrics ? { metrics } : {}),
    ...(toolsets ? { toolsets } : {}),
  });
  return { loop, policy, toolCalls: rows, sandboxes, approvals, clock, ids };
}

/** The builder's tool step over a test Loop, as `createContext` wires it: the Loop matches and prices, Gate 2's narrowing applies a Skill. */
export function contextTools(
  loop: IToolMatcher & Pick<IToolOffer, "offeredSpecs">,
): Pick<ContextBuilderDeps, "toolMatcher" | "toolOffer" | "narrowToCeiling"> {
  return { toolMatcher: loop, toolOffer: loop, narrowToCeiling };
}
