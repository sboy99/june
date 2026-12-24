/** Turns scripted from outside, which run in place of what June would decide. */
import type { Plan } from "./plan.ts";
import { SCRIPTED_TOOL_MS } from "./timing.ts";

export interface FakeTurn {
  /** The message that starts this Turn. */
  readonly message: string;
  readonly calls: readonly {
    readonly tool: string;
    readonly args: Readonly<Record<string, unknown>>;
    /** Gate 2's decision; a call it denies never runs. */
    readonly gate2: "allow" | "deny";
    /** How the call went, when it ran. */
    readonly ok: boolean;
    readonly output: string;
  }[];
  readonly reply: string;
}

export function scriptedPlan({ calls, reply }: FakeTurn): Plan {
  return {
    tools: calls.map(({ tool, args, gate2, ok, output }) => ({
      tool,
      args,
      output,
      durationMs: SCRIPTED_TOOL_MS,
      denied: gate2 === "deny",
      failed: !ok,
    })),
    reply,
  };
}
