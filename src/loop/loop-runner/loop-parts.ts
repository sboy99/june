import { ApprovalGate } from "./approval-gate.ts";
import { LoopBudgets } from "./loop-budgets.ts";
import { ModelStreamer } from "./model-streamer.ts";
import { StepRunner } from "./step-runner.ts";
import { StopAuditor } from "./stop-auditor.ts";
import { ToolCallRunner } from "./tool-call-runner.ts";
import { ToolOffering } from "./tool-offering.ts";
import type { LoopDeps } from "./types.ts";
import { UsageEstimator } from "./usage-estimator.ts";

/** The pieces `LoopRunner` coordinates. */
export interface LoopParts {
  readonly offering: Pick<ToolOffering, "offer" | "select">;
  readonly budgets: Pick<LoopBudgets, "start" | "closingText">;
  readonly steps: Pick<StepRunner, "runSteps">;
  readonly auditor: Pick<StopAuditor, "record">;
}

/** Builds the default pieces for a runner's deps. */
export function createLoopParts(deps: LoopDeps): LoopParts {
  const { gateway, tools, toolGate, tracer, stored, support } = deps;
  const usage = new UsageEstimator();
  const offering = new ToolOffering(tools, support.selector, support.toolsetDescriptions ?? {});
  const approvals = new ApprovalGate(support.approvals, tracer);
  return {
    offering,
    budgets: new LoopBudgets(support.prices, support.clock),
    auditor: new StopAuditor(support.audit, support.clock),
    steps: new StepRunner(
      {
        offering,
        streamer: new ModelStreamer(gateway, tracer, support.reserveTokens, usage),
        calls: new ToolCallRunner(tools, toolGate, tracer, stored, support.ids, approvals),
        usage,
      },
      support.compactor,
      support.metrics,
    ),
  };
}
