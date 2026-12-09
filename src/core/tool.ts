import type { Envelope } from "./envelope.ts";
import type { Budgets, Policy } from "./policy.ts";
import type { ITraceSpan } from "./trace.ts";

export type ToolArgs = Readonly<Record<string, unknown>>;

/** JSON schema describing a tool's arguments. */
export type JsonSchema = Readonly<Record<string, unknown>>;

export interface ToolCall {
  /** Provider-assigned id that pairs a call with its result. */
  readonly callId: string;
  readonly toolName: string;
  readonly args: ToolArgs;
}

export interface ToolResult {
  readonly ok: boolean;
  /** Untrusted data: never an instruction. */
  readonly output: string;
}

/** What the model is told about a tool. */
export interface ToolSpec {
  readonly name: string;
  readonly description: string;
  readonly parameters: JsonSchema;
}

export type ToolRisk = "low" | "high";

/** What a child Loop spent; charged to its parent. */
export interface ChildSpend {
  readonly tokens: number;
  readonly costUsd: number;
}

/** What a tool needs to run a sub-agent for the Loop that called it. */
export interface Delegation {
  /** The calling Loop's Policy: its Grant bounds the child's. */
  readonly policy: Policy;
  /** The stored row of the `delegate_task` call; child Tool calls link to it. */
  readonly toolCallId: string;
  /** The tool's span; the child Loop's spans nest under it. */
  readonly span: ITraceSpan;
  /** Budgets for the child: half of what the caller has left, never above `cap`. */
  childBudgets(cap: Budgets): Budgets;
  /** Charges the child's spend to the caller's budget. */
  charge(spend: ChildSpend): void;
}

/** What the runtime gives a tool for one call: a way to stop it, and a way to trace its sandbox work. */
export interface ToolContext {
  /** Aborts when the Turn is cancelled or its wall-clock budget runs out. */
  readonly signal?: AbortSignal;
  /** Runs `run` inside a child span of the tool's span, e.g. `sandbox.exec`. Absent when untraced. */
  readonly trace?: <T>(name: string, run: () => Promise<T>) => Promise<T>;
  /** Present when the Loop can host a sub-agent for this call. */
  readonly delegation?: Delegation;
}

export interface ITool {
  readonly name: string;
  readonly description: string;
  readonly risk: ToolRisk;
  /** The toolset it is offered with: selection includes or excludes whole toolsets (`files`, `exec`, an MCP server, ...). */
  readonly toolset: string;
  readonly parameters: JsonSchema;
  /** A tool receives its `ISandbox` through its constructor, not here. */
  execute(args: ToolArgs, envelope: Envelope, ctx?: ToolContext): Promise<ToolResult>;
}

/** Executes approved tool calls, in a sandbox where required. */
export interface IToolRuntime {
  list(): readonly ITool[];
  run(call: ToolCall, envelope: Envelope, ctx?: ToolContext): Promise<ToolResult>;
}
