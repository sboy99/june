import type { Envelope } from "./envelope.ts";
import type { ModelMessage, ModelUsage } from "./model.ts";
import type { Policy } from "./policy.ts";
import type { ToolArgs, ToolCall, ToolResult } from "./tool.ts";

/** Why a Loop ended. Hitting a budget is never a silent cut. */
export type StopReason = "end" | "budget_steps" | "budget_tokens" | "budget_cost" | "budget_time";

export type ApprovalDecision = "approved" | "denied";

export type LoopEvent =
  | { readonly type: "delta"; readonly text: string }
  | { readonly type: "tool_call"; readonly call: ToolCall }
  | { readonly type: "tool_result"; readonly callId: string; readonly result: ToolResult }
  | {
      readonly type: "approval_requested";
      readonly approvalId: string;
      readonly callId: string;
      readonly toolName: string;
      readonly args: ToolArgs;
    }
  | {
      readonly type: "done";
      readonly stopReason: StopReason;
      readonly steps: number;
      readonly model: string;
      readonly usage: ModelUsage;
    };

/** Runs the Steps of a Turn: model, Gate 2, optional Approval, tool, repeat. */
export interface ILoopRunner {
  run(
    envelope: Envelope,
    context: readonly ModelMessage[],
    policy: Policy,
    signal: AbortSignal,
  ): AsyncIterable<LoopEvent>;
}

/** Awaits a human decision in-process. A timeout is a denial, and a restart is a denial. */
export interface IApprovalPause {
  request(envelope: Envelope, call: ToolCall): Promise<ApprovalDecision>;
  answer(approvalId: string, decision: ApprovalDecision): void;
}
