import type { ITool, Policy, ToolArgs, ToolResult, ToolSelection, ToolSpec } from "@june/core";
import { isGranted } from "./offered-tools.ts";

/** The meta tool the Loop offers while a granted toolset is held back. The Loop runs it itself. */
export const TOOLS_LOAD = "tools.load";
/** Loads one Loop may make; after that `tools.load` is no longer offered and a call is refused. */
export const MAX_TOOL_LOADS = 3;

/** Granted toolsets the selection leaves out, sorted by name. A toolset outside the Grant never appears. */
export function heldBackToolsets(policy: Policy, tools: readonly ITool[], selection: ToolSelection): readonly string[] {
  const { toolsets } = selection;
  if (toolsets === null) return [];
  const granted = new Set(tools.filter((t) => isGranted(policy, t)).map((t) => t.toolset));
  return [...granted].filter((name) => !toolsets.includes(name)).toSorted();
}

/** One line for a toolset: its built-in description, or (an MCP server) its tools' descriptions. */
function describeToolset(name: string, tools: readonly ITool[], descriptions: Readonly<Record<string, string>>): string {
  const text = descriptions[name] ?? tools.filter((t) => t.toolset === name).map((t) => t.description).join(" ");
  return text.replace(/\s+/g, " ").trim();
}

/** The `tools.load` spec: its description lists each held-back toolset on one line. */
export function toolsLoadSpec(
  heldBack: readonly string[],
  tools: readonly ITool[],
  descriptions: Readonly<Record<string, string>>,
): ToolSpec {
  const lines = heldBack.map((name) => `- ${name}: ${describeToolset(name, tools, descriptions)}`);
  return {
    name: TOOLS_LOAD,
    description: [
      "Load a toolset whose tools are not offered yet. Its tools are offered from your next step.",
      `Call it only when you need one of these tools; at most ${MAX_TOOL_LOADS} loads per turn. Loadable toolsets:`,
      ...lines,
    ].join("\n"),
    parameters: {
      type: "object",
      properties: { toolset: { type: "string", enum: [...heldBack], description: "The toolset to load." } },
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
export function loadToolset(args: ToolArgs, heldBack: readonly string[], selection: ToolSelection, loads: number): LoadOutcome {
  const refuse = (output: string): LoadOutcome => ({ selection, result: { ok: false, output } });
  if (loads >= MAX_TOOL_LOADS) return refuse(`Refused: the limit of ${MAX_TOOL_LOADS} loads per turn is reached.`);
  const { toolset } = args;
  if (typeof toolset !== "string" || !heldBack.includes(toolset)) {
    const loadable = heldBack.length > 0 ? heldBack.join(", ") : "none";
    return refuse(`Refused: not a loadable toolset. Loadable: ${loadable}.`);
  }
  return {
    loaded: toolset,
    selection: { ...selection, toolsets: [...(selection.toolsets ?? []), toolset] },
    result: { ok: true, output: `Loaded toolset ${toolset}. Its tools are offered from the next step.` },
  };
}
