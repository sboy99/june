import type { Chunk, ToolArgs } from "../core";

export interface ToolCallDelta {
  readonly index?: number;
  readonly id?: string;
  readonly function?: { readonly name?: string; readonly arguments?: string };
}

interface Partial {
  id: string | undefined;
  name: string;
  args: string;
}

type ToolCallChunk = Extract<Chunk, { type: "tool_call" }>;

const INVALID_ARGS = "Tool arguments were not valid JSON";
const MISSING_NAME = "Tool call had no tool name";

/** Accumulates streamed `tool_calls` deltas per index and builds one whole call each. */
export class ToolCallAssembler {
  private readonly partials = new Map<number, Partial>();

  public add(deltas: readonly ToolCallDelta[]): void {
    for (const delta of deltas) {
      const index = delta.index ?? 0;
      const partial = this.partials.get(index) ?? { id: undefined, name: "", args: "" };
      partial.id ??= delta.id;
      partial.name += delta.function?.name ?? "";
      partial.args += delta.function?.arguments ?? "";
      this.partials.set(index, partial);
    }
  }

  /** The completed calls in index order. */
  public finish(): ToolCallChunk[] {
    return [...this.partials.entries()]
      .sort(([a], [b]) => a - b)
      .map(([index, partial]) => build(index, partial));
  }
}

function build(index: number, partial: Partial): ToolCallChunk {
  const base = {
    type: "tool_call",
    callId: partial.id ?? `call_${index}`,
    toolName: partial.name,
  } as const;
  if (partial.name === "") return { ...base, args: {}, argsError: MISSING_NAME };
  const args = parseArgs(partial.args);
  return args === undefined ? { ...base, args: {}, argsError: INVALID_ARGS } : { ...base, args };
}

function parseArgs(text: string): ToolArgs | undefined {
  if (text.trim() === "") return {};
  try {
    const value: unknown = JSON.parse(text);
    const isObject = typeof value === "object" && value !== null && !Array.isArray(value);
    return isObject ? (value as ToolArgs) : undefined;
  } catch {
    return undefined;
  }
}
