import { ApprovalPause } from "@june/approvals";
import { defaultUserPolicy } from "@june/config";
import type {
  IApprovalRepository,
  IAuditLog,
  IModelGateway,
  ITracer,
  IToolCallRepository,
  ILoopRunner,
  Policy,
} from "@june/core";
import { InProcessEventBus } from "@june/events";
import { FakeSandboxFactory, type FakeSandboxOptions } from "@june/sandbox";
import { InMemoryApprovalRepository, InMemoryToolCallRepository } from "@june/store";
import { createLoop } from "./loop.ts";

const TEST_BUDGETS = { maxSteps: 12, maxTokens: 60_000, maxCostUsd: 0.5, maxWallMs: 120_000, approvalTimeoutMs: 300_000 };
const TEST_OUTPUT_MAX_CHARS = 8192;

export interface TestLoopOptions {
  readonly gateway: IModelGateway;
  readonly audit: IAuditLog;
  readonly tracer: ITracer;
  readonly sandbox?: FakeSandboxOptions;
  readonly outputMaxChars?: number;
  readonly toolCalls?: IToolCallRepository;
  readonly approvalRepository?: IApprovalRepository;
  readonly approvalTimeoutMs?: number;
}

export interface TestLoop {
  readonly loop: ILoopRunner;
  readonly policy: Policy;
  readonly toolCalls: IToolCallRepository;
  readonly sandboxes: FakeSandboxFactory;
  readonly approvals: ApprovalPause;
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
  approvalTimeoutMs,
}: TestLoopOptions): TestLoop {
  const policy = defaultUserPolicy({ ...TEST_BUDGETS, ...(approvalTimeoutMs ? { approvalTimeoutMs } : {}) });
  const sandboxes = new FakeSandboxFactory(sandbox);
  const events = new InProcessEventBus();
  const approvals = new ApprovalPause(approvalRepository ?? new InMemoryApprovalRepository(), audit, events);
  const loop = createLoop({
    gateway,
    sandboxes,
    audit,
    events,
    tracer,
    approvals,
    policies: { user: policy },
    outputMaxChars: outputMaxChars ?? TEST_OUTPUT_MAX_CHARS,
  });
  return { loop, policy, toolCalls: toolCalls ?? new InMemoryToolCallRepository(), sandboxes, approvals };
}
