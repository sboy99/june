import type { Envelope } from "./envelope.ts";
import type { ModelMessage, ModelUsage } from "./model.ts";
import type { Policy, ToolVerdict } from "./policy.ts";
import type { ToolArgs, ToolCall, ToolResult, ToolSpec } from "./tool.ts";
import type { ToolQuery, ToolSelection } from "./toolset.ts";
import type { ITraceSpan } from "./trace.ts";

/** Why a Loop ended. Hitting a budget is never a silent cut. */
export type StopReason = "end" | "budget_steps" | "budget_tokens" | "budget_cost" | "budget_time";

export type ApprovalDecision = "approved" | "denied";

export type LoopEvent =
  | { readonly type: "delta"; readonly text: string }
  /** The model is reasoning before its reply; shown live, never stored. */
  | { readonly type: "thinking" }
  /** `call.args` are the stored form (redacted, capped), never the raw args. */
  | {
      readonly type: "tool_call";
      readonly call: ToolCall;
      readonly verdict: ToolVerdict;
      /** Id of the stored `tool_calls` row; the Turn inserts the row under this id. */
      readonly recordId: string;
    }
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
  /** The Approval wait is over. Wall-clock time spent between `approval_requested` and this event is not budgeted. */
  | {
      readonly type: "approval_decided";
      readonly approvalId: string;
      readonly callId: string;
      readonly decision: ApprovalDecision;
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
    /**
     * The toolsets to offer, chosen by the caller (a chat Turn selects before it builds its context).
     * Absent: the Loop selects on its last user message (a Run's prompt, a sub-agent's task).
     */
    selection?: ToolSelection,
  ): AsyncIterable<LoopEvent>;
}

/**
 * Which tool definitions a Loop offers the model. The one place offered tools are decided, so a Turn
 * counts exactly what is sent. Selection only narrows the Grant; Gate 2 still judges every call.
 */
export interface IToolOffer {
  /**
   * The specs a Loop's first Step offers under `policy`, narrowed to `selection` (default: every
   * granted tool), sorted by toolset then name, then `tools.load` while a granted toolset is held back.
   */
  offeredSpecs(policy: Policy, selection?: ToolSelection): readonly ToolSpec[];
  /** Picks toolsets by intent. Never throws: a failure offers every granted tool (`fallback`). */
  selectTools(
    policy: Policy,
    query: ToolQuery,
    scope: { readonly traceId?: string; readonly parent?: ITraceSpan },
  ): Promise<ToolSelection>;
}

/** An Approval that is open: its id is known at once, the decision arrives later. */
export interface PendingApproval {
  readonly approvalId: string;
  /** Resolves `denied` on timeout, abort or an explicit deny. Never rejects. */
  readonly decision: Promise<ApprovalDecision>;
}

export interface OpenApprovalOptions {
  /** The `tool_calls` row the Approval is about. */
  readonly toolCallId: string;
  readonly timeoutMs: number;
  /** Aborting counts as a denial. */
  readonly signal: AbortSignal;
}

/** `not_found`: unknown id, or an id owned by another user or Session. `already_decided`: answered, timed out or denied by a restart. */
export type AnswerOutcome = "decided" | "not_found" | "already_decided";

export interface ApprovalScope {
  readonly userId: string;
  /** The Approval must belong to this Session. */
  readonly sessionId: string;
}

/** Awaits a human decision in-process. A timeout is a denial, and a restart is a denial. */
export interface IApprovalPause {
  open(envelope: Envelope, call: ToolCall, options: OpenApprovalOptions): Promise<PendingApproval>;
  answer(
    scope: ApprovalScope,
    approvalId: string,
    decision: ApprovalDecision,
  ): Promise<AnswerOutcome>;
}
