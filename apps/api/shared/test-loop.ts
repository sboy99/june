import { fakeClock, fakeIds, fakePrompts } from "@june/core";
import { ApprovalPause } from "@june/approvals";
import { COMPACTION_THRESHOLD, CONTEXT_WINDOW_TOKENS, defaultUserPolicy, unattendedPolicy } from "@june/config";
import type {
  Budgets,
  IApprovalRepository,
  IAuditLog,
  IClock,
  IIdGenerator,
  IModelGateway,
  ITool,
  ITracer,
  IScheduleRepository,
  IToolCallRepository,
  ILoopRunner,
  IToolOffer,
  ModelPriceTable,
  Policy,
} from "@june/core";

import { InProcessEventBus } from "@june/events";
import { FakeSandboxFactory, type FakeSandboxOptions } from "@june/sandbox";
import { InMemoryApprovalRepository, InMemoryToolCallRepository } from "@june/store";
import { createLoop, type LoopDeps } from "./loop.ts";

const TEST_BUDGETS: Budgets = { maxSteps: 12, maxTokens: 60_000, maxCostUsd: 0.5, maxWallMs: 120_000, approvalTimeoutMs: 300_000 };
const TEST_OUTPUT_MAX_CHARS = 8192;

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
  readonly contextWindowTokens?: number;
  readonly clock?: IClock;
  readonly ids?: IIdGenerator;
  readonly extraTools?: readonly ITool[];
  /** Turns on `cronjob` over these Schedules. */
  readonly schedules?: IScheduleRepository;
  /** Turns on `skill_manage`. */
  readonly skillManage?: LoopDeps["skillManage"];
  /** Replaces the default user Policy. */
  readonly policy?: Policy;
  readonly metrics?: LoopDeps["metrics"];
}

export interface TestLoop {
  readonly loop: ILoopRunner & IToolOffer;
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
  contextWindowTokens,
  clock = fakeClock(),
  ids = fakeIds(),
  extraTools,
  policy: policyOverride,
  schedules,
  skillManage,
  metrics,
}: TestLoopOptions): TestLoop {
  const policy = policyOverride ?? defaultUserPolicy(budgets ?? TEST_BUDGETS);
  const sandboxes = new FakeSandboxFactory(sandbox);
  const events = new InProcessEventBus();
  const approvals = new ApprovalPause(approvalRepository ?? new InMemoryApprovalRepository(), audit, events, clock, ids);
  const rows = toolCalls ?? new InMemoryToolCallRepository();
  const loop = createLoop({
    gateway,
    sandboxes,
    audit,
    events,
    tracer,
    approvals,
    policies: { user: policy, subagent: unattendedPolicy("subagent", policy.budgets) },
    delegation: { toolCalls: rows, prompts: fakePrompts() },
    ...(schedules ? { schedules } : {}),
    ...(skillManage ? { skillManage } : {}),
    outputMaxChars: outputMaxChars ?? TEST_OUTPUT_MAX_CHARS,
    prices: prices ?? {},
    warn: warn ?? (() => {}),
    compaction: { windowTokens: contextWindowTokens ?? CONTEXT_WINDOW_TOKENS, threshold: COMPACTION_THRESHOLD },
    clock,
    ids,
    ...(extraTools ? { extraTools } : {}),
    ...(metrics ? { metrics } : {}),
  });
  return { loop, policy, toolCalls: rows, sandboxes, approvals, clock, ids };
}
