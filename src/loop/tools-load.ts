import { SPAN_NAME } from "@june/core";
import type {
  ITool,
  Policy,
  ToolArgs,
  ToolResult,
  ToolRule,
  ToolSelection,
  ToolSpec,
} from "@june/core";

import { describeToolset, grantedToolsets, isGranted } from "./offered-tools.ts";

/** The meta tool the Loop offers while a granted toolset is held back. The Loop runs it itself. */
export const TOOLS_LOAD = SPAN_NAME.toolsLoad;
/** Loads one Loop may make; after that `tools.load` is no longer offered and a call is refused. */
export const MAX_TOOL_LOADS = 3;

/**
 * The implicit Grant rule for `tools.load`. It comes after the Policy's own rules, so a Policy that
 * names `tools.load` (deny, ask, a hard-deny pattern) decides first; otherwise Gate 2 allows it.
 */
const LOAD_RULE: ToolRule = { tool: TOOLS_LOAD, verdict: "allow" };

/** The Grant Gate 2 judges a Loop's calls with: the Policy's rules, then the implicit `tools.load` rule. */
export function withLoadRule(grant: readonly ToolRule[]): readonly ToolRule[] {
  return [...grant, LOAD_RULE];
}

/** True when Gate 2 would not refuse every `tools.load` call outright, so the Loop may offer it. */
export function isLoadGranted(policy: Pick<Policy, "grant">): boolean {
  return isGranted({ grant: withLoadRule(policy.grant) }, { name: TOOLS_LOAD });
}

/** Granted toolsets the selection leaves out, sorted by name. A toolset outside the Grant never appears. */
export function heldBackToolsets(
  policy: Policy,
  tools: readonly ITool[],
  selection: ToolSelection,
): readonly string[] {
  const { toolsets } = selection;
  if (toolsets === null) return [];
  return grantedToolsets(policy, tools)
    .filter((name) => !toolsets.includes(name))
    .toSorted();
}

/** One line for a toolset in the `tools.load` description. */
const describeLine = (
  name: string,
  tools: readonly ITool[],
  descriptions: Readonly<Record<string, string>>,
): string => describeToolset(name, tools, descriptions).replace(/\s+/g, " ").trim();

/** The `tools.load` spec: its description lists each held-back toolset on one line. */
export function toolsLoadSpec(
  heldBack: readonly string[],
  tools: readonly ITool[],
  descriptions: Readonly<Record<string, string>>,
): ToolSpec {
  const lines = heldBack.map((name) => `- ${name}: ${describeLine(name, tools, descriptions)}`);
  return {
    name: TOOLS_LOAD,
    description: [
      "Load a toolset whose tools are not offered yet. Its tools are offered from your next step.",
      `Call it only when you need one of these tools; at most ${MAX_TOOL_LOADS} loads per turn. Loadable toolsets:`,
      ...lines,
    ].join("\n"),
    parameters: {
      type: "object",
      properties: {
        toolset: { type: "string", enum: [...heldBack], description: "The toolset to load." },
      },
      required: ["toolset"],
      additionalProperties: false,
    },
  };
}

export interface LoadOutcome {
  /** The toolset loaded; absent when the load was refused. */
  readonly loaded?: string;
  /** The selection from the next Step on: unchanged when refused. */
  readonly selection: ToolSelection;
  /** What the model is told. */
  readonly result: ToolResult;
}

/**
 * Runs one `tools.load` call. Only a held-back toolset can be loaded, so a load never widens the
 * Grant; a load past `MAX_TOOL_LOADS` is refused. `loads` counts the loads already made this Loop.
 */
export function loadToolset(
  args: ToolArgs,
  heldBack: readonly string[],
  selection: ToolSelection,
  loads: number,
): LoadOutcome {
  const refuse = (output: string): LoadOutcome => ({ selection, result: { ok: false, output } });
  if (loads >= MAX_TOOL_LOADS)
    return refuse(`Refused: the limit of ${MAX_TOOL_LOADS} loads per turn is reached.`);
  const { toolset } = args;
  if (typeof toolset !== "string" || !heldBack.includes(toolset)) {
    const loadable = heldBack.length > 0 ? heldBack.join(", ") : "none";
    return refuse(`Refused: not a loadable toolset. Loadable: ${loadable}.`);
  }
  return {
    loaded: toolset,
    selection: { ...selection, toolsets: [...(selection.toolsets ?? []), toolset] },
    result: {
      ok: true,
      output: `Loaded toolset ${toolset}. Its tools are offered from the next step.`,
    },
  };
}
