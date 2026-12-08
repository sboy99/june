import { COMPACTION_THRESHOLD, CONTEXT_WINDOW_TOKENS, defaultUserPolicy } from "@june/config";
import type {
  Budgets,
  IAuditLog,
  IModelGateway,
  ITracer,
  IToolCallRepository,
  ILoopRunner,
  ModelPriceTable,
  Policy,
} from "@june/core";
import { InProcessEventBus } from "@june/events";
import { FakeSandboxFactory, type FakeSandboxOptions } from "@june/sandbox";
import { InMemoryToolCallRepository } from "@june/store";
import { createLoop } from "./loop.ts";

const TEST_BUDGETS: Budgets = { maxSteps: 12, maxTokens: 60_000, maxCostUsd: 0.5, maxWallMs: 120_000, approvalTimeoutMs: 300_000 };
const TEST_OUTPUT_MAX_CHARS = 8192;

export interface TestLoopOptions {
  readonly gateway: IModelGateway;
  readonly audit: IAuditLog;
  readonly tracer: ITracer;
  readonly sandbox?: FakeSandboxOptions;
  readonly outputMaxChars?: number;
  readonly toolCalls?: IToolCallRepository;
  readonly budgets?: Budgets;
  readonly prices?: ModelPriceTable;
  readonly warn?: (message: string) => void;
  readonly contextWindowTokens?: number;
  readonly now?: () => number;
}

export interface TestLoop {
  readonly loop: ILoopRunner;
  readonly policy: Policy;
  readonly toolCalls: IToolCallRepository;
  readonly sandboxes: FakeSandboxFactory;
}

/**
 * The production Loop (`createLoop`) over a FakeSandbox, the default user Policy and in-memory
 * tool call rows. For tests and hard Evals only.
 */
export function createTestLoop({
  gateway,
  audit,
  tracer,
  sandbox,
  outputMaxChars,
  toolCalls,
  budgets,
  prices,
  warn,
  contextWindowTokens,
  now,
}: TestLoopOptions): TestLoop {
  const policy = defaultUserPolicy(budgets ?? TEST_BUDGETS);
  const sandboxes = new FakeSandboxFactory(sandbox);
  const loop = createLoop({
    gateway,
    sandboxes,
    audit,
    events: new InProcessEventBus(),
    tracer,
    policies: { user: policy },
    outputMaxChars: outputMaxChars ?? TEST_OUTPUT_MAX_CHARS,
    prices: prices ?? {},
    warn: warn ?? (() => {}),
    compaction: { windowTokens: contextWindowTokens ?? CONTEXT_WINDOW_TOKENS, threshold: COMPACTION_THRESHOLD },
    ...(now ? { now } : {}),
  });
  return { loop, policy, toolCalls: toolCalls ?? new InMemoryToolCallRepository(), sandboxes };
}
