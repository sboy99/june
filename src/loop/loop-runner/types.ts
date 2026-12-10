import type {
  Envelope,
  GuardVerdict,
  IApprovalPause,
  IAuditLog,
  IClock,
  IGuard,
  IIdGenerator,
  IMetrics,
  IModelGateway,
  IToolRuntime,
  ITracer,
  ITraceSpan,
  ModelMessage,
  ModelUsage,
  Policy,
  StopReason,
  ToolArgs,
  ToolCall,
  ToolResult,
  ToolRule,
  ToolSelection,
  ToolSpec,
  ToolVerdict,
} from "@june/core";

import type { BudgetTracker } from "../budget-tracker.ts";
import type { ContextCompactor } from "../context-compactor.ts";
import type { PriceTable } from "../price-table.ts";
import type { StoredForm } from "../stored-form.ts";
import type { ToolsetSelector } from "../toolset-selector.ts";

/** What a Loop needs beyond its collaborators for budgets, compaction, Approvals and the audit trail. */
export interface LoopSupport {
  readonly audit: IAuditLog;
  /** Pauses the Loop on an `ask` verdict until a person answers. */
  readonly approvals: IApprovalPause;
  readonly prices: PriceTable;
  readonly compactor: ContextCompactor;
  /** Output reserve of the Tier window, sent as `max_tokens` on every model request. */
  readonly reserveTokens: number;
  /** Clock for the wall-clock budget and event times; tests inject one. */
  readonly clock: IClock;
  readonly ids: IIdGenerator;
  /** Receives `model.cost_usd` per model call. */
  readonly metrics?: IMetrics;
  /** Picks the offered toolsets by intent. Absent: every granted tool is offered. */
  readonly selector?: Pick<ToolsetSelector, "select">;
  /** One line per built-in toolset, listed by `tools.load`; an MCP server is described by its tools. */
  readonly toolsetDescriptions?: Readonly<Record<string, string>>;
}

/** The collaborators `LoopRunner` is built from. */
export interface LoopDeps {
  readonly gateway: IModelGateway;
  readonly tools: IToolRuntime;
  readonly toolGate: IGuard;
  readonly tracer: ITracer;
  readonly stored: StoredForm;
  readonly support: LoopSupport;
}

/** A tool call as the model made it, before Gate 2. */
export interface PendingCall {
  readonly call: ToolCall;
  readonly argsError: string | undefined;
}

export interface StepOutcome {
  readonly text: string;
  readonly calls: readonly PendingCall[];
  readonly model: string;
  readonly usage: ModelUsage;
  /** The model stream was cut off because the wall-clock budget ran out. */
  readonly timedOut: boolean;
}

/** Facts that hold for the whole run of one Loop. */
export interface RunScope {
  readonly envelope: Envelope;
  readonly policy: Policy;
  /** Aborts when the client goes away. */
  readonly signal: AbortSignal;
  readonly span: ITraceSpan;
  /** Wall-clock and cost tracking. An Approval wait must run inside `budget.pausedDuring`. */
  readonly budget: BudgetTracker;
  /** The Grant Gate 2 judges every call with: the Policy's rules, then the implicit `tools.load` rule. */
  readonly grant: readonly ToolRule[];
}

/** The offered toolsets and the loads made so far (at most `MAX_TOOL_LOADS`); each `tools.load` adds one toolset. */
export interface Loads {
  readonly selection: ToolSelection;
  readonly count: number;
}

/** What a running Loop has accumulated after its last Step. Each Step returns a new one. */
export interface Progress {
  readonly messages: readonly ModelMessage[];
  readonly usage: ModelUsage;
  readonly model: string;
  readonly steps: number;
  /** The offered specs are recomputed from this every Step. */
  readonly loads: Loads;
}

/** What one Step offers the model. */
export interface Offer {
  readonly specs: readonly ToolSpec[];
  /** Estimated tokens of `specs`; they share the input budget with the messages. */
  readonly tokens: number;
}

/** How one Step ended: a reason to stop, `next` to go on, or `aborted` when the client left. */
export type StepEnd = StopReason | "next" | "aborted";
export interface StepResult {
  readonly end: StepEnd;
  readonly progress: Progress;
}

/** How the Steps of a Loop ended. */
export interface StepsEnd {
  readonly stop: StopReason | "aborted";
  readonly progress: Progress;
}

/** A finished tool call: the tool message and the loads after it (changed only by `tools.load`). */
export interface CallDone {
  readonly message: ModelMessage;
  readonly loads: Loads;
}
/** How one tool call ended: done, or why the Loop must stop. */
export type CallEnd = CallDone | "aborted" | "budget_time";
/** How the tool calls of one Step ended, with the tool messages produced before any stop. */
export interface CallsEnd {
  readonly end: "next" | "aborted" | "budget_time";
  readonly messages: readonly ModelMessage[];
  readonly loads: Loads;
}

export interface CallPlan {
  readonly verdict: GuardVerdict;
  readonly action: ToolVerdict;
  readonly recordId: string;
  /** The stored form of the call's name and id, safe for events, rows and spans. */
  readonly shown: { readonly callId: string; readonly toolName: string };
  readonly storedArgs: ToolArgs;
  readonly costUsd: number;
}

export interface Executed {
  readonly ran: boolean;
  readonly result: ToolResult;
  readonly timedOut: boolean;
  readonly loads: Loads;
}
