import type { Envelope } from "./envelope.ts";
import type { ITraceSpan } from "./trace.ts";
import type { ModelMessage, ModelUsage } from "./model.ts";
import type { Policy, ToolVerdict } from "./policy.ts";
import type { ToolArgs, ToolCall, ToolResult } from "./tool.ts";

/** Why a Loop ended. Hitting a budget is never a silent cut. */
export type StopReason = "end" | "budget_steps" | "budget_tokens" | "budget_cost" | "budget_time";

export type ApprovalDecision = "approved" | "denied";

export type LoopEvent =
  | { readonly type: "delta"; readonly text: string }
  /** `call.args` are the stored form (redacted, capped), never the raw args. */
  | { readonly type: "tool_call"; readonly call: ToolCall; readonly verdict: ToolVerdict }
  /** `result.output` is the stored form (redacted, capped). `ran` is false when the call never reached the tool. */
  | {
      readonly type: "tool_result";
      readonly callId: string;
      readonly result: ToolResult;
      readonly ran: boolean;
      /** This call's share of the model cost of the Step that made it, in USD. */
      readonly costUsd?: number;
    }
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
      /** Model cost of the whole Loop in USD, from the price table. */
      readonly costUsd: number;
    };

/** Runs the Steps of a Turn: model, Gate 2, optional Approval, tool, repeat. */
export interface ILoopRunner {
  run(
    envelope: Envelope,
    context: readonly ModelMessage[],
    policy: Policy,
    signal: AbortSignal,
    /** Parent for the Loop's spans, so they nest under the Turn. */
    parentSpan?: ITraceSpan,
  ): AsyncIterable<LoopEvent>;
}

/** Awaits a human decision in-process. A timeout is a denial, and a restart is a denial. */
export interface IApprovalPause {
  request(envelope: Envelope, call: ToolCall): Promise<ApprovalDecision>;
  answer(approvalId: string, decision: ApprovalDecision): void;
}
