import type { Envelope } from "./envelope.ts";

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

/** What the runtime gives a tool for one call: a way to stop it, and a way to trace its sandbox work. */
export interface ToolContext {
  /** Aborts when the Turn is cancelled or its wall-clock budget runs out. */
  readonly signal?: AbortSignal;
  /** Runs `run` inside a child span of the tool's span, e.g. `sandbox.exec`. Absent when untraced. */
  readonly trace?: <T>(name: string, run: () => Promise<T>) => Promise<T>;
}

export interface ITool {
  readonly name: string;
  readonly description: string;
  readonly risk: ToolRisk;
  readonly parameters: JsonSchema;
  /** A tool receives its `ISandbox` through its constructor, not here. */
  execute(args: ToolArgs, envelope: Envelope, ctx?: ToolContext): Promise<ToolResult>;
}

/** Executes approved tool calls, in a sandbox where required. */
export interface IToolRuntime {
  list(): readonly ITool[];
  run(call: ToolCall, envelope: Envelope, ctx?: ToolContext): Promise<ToolResult>;
}
