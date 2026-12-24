/** Turns scripted from outside, which run in place of what June would decide. */
import { askWords } from "@june/contracts/ask-words";
import type { ToolVerdict } from "@june/contracts/tool-calls";
import type { Gate, Plan } from "./plan.ts";
import { SCRIPTED_TOOL_MS } from "./timing.ts";

export interface FakeTurn {
  /** The message that starts this Turn. */
  readonly message: string;
  readonly calls: readonly {
    readonly tool: string;
    readonly args: Readonly<Record<string, unknown>>;
    /** Gate 2's decision; a call it denies never runs, and one it asks about runs once approved. */
    readonly gate2: ToolVerdict;
    /** How the call went, when it ran. */
    readonly ok: boolean;
    readonly output: string;
  }[];
  readonly reply: string;
}

const gateOf = (gate2: ToolVerdict, tool: string, args: Readonly<Record<string, unknown>>): Gate =>
  gate2 === "ask" ? { gate2, ask: askWords(tool, args) } : { gate2 };

export function scriptedPlan({ calls, reply }: FakeTurn): Plan {
  return {
    tools: calls.map(({ tool, args, gate2, ok, output }) => ({
      tool,
      args,
      output,
      durationMs: SCRIPTED_TOOL_MS,
      ...gateOf(gate2, tool, args),
      failed: !ok,
    })),
    reply,
  };
}
