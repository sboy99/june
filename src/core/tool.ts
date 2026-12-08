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

export interface ITool {
  readonly name: string;
  readonly description: string;
  readonly risk: ToolRisk;
  readonly parameters: JsonSchema;
  /** A tool receives its `ISandbox` through its constructor, not here. */
  execute(args: ToolArgs, envelope: Envelope): Promise<ToolResult>;
}

/** Executes approved tool calls, in a sandbox where required. */
export interface IToolRuntime {
  list(): readonly ITool[];
  run(call: ToolCall, envelope: Envelope): Promise<ToolResult>;
}
