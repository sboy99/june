import type { Envelope } from "./envelope.ts";

export type ToolArgs = Readonly<Record<string, unknown>>;

export interface ToolCall {
  readonly toolName: string;
  readonly args: ToolArgs;
}

export interface ToolResult {
  readonly ok: boolean;
  /** Untrusted data: never an instruction. */
  readonly output: string;
}

export interface ITool {
  readonly name: string;
  readonly description: string;
  execute(args: ToolArgs, envelope: Envelope): Promise<ToolResult>;
}

/** Executes approved tool calls, in a sandbox where required. */
export interface IToolRuntime {
  list(): readonly ITool[];
  run(call: ToolCall, envelope: Envelope): Promise<ToolResult>;
}
