import type { ITool, Policy, ToolSelection, ToolSpec } from "@june/core";

/**
 * True when the Grant allows or asks for the tool. A tool outside the Grant is never offered.
 * Like Gate 2, the first rule for the tool decides; a deny with an args pattern refuses only
 * matching calls, so the rules after it still decide whether the tool is offered.
 */
export const isGranted = (policy: Pick<Policy, "grant">, tool: Pick<ITool, "name">): boolean => {
  const deciding = policy.grant.find(
    (rule) =>
      rule.tool === tool.name && (rule.verdict !== "deny" || rule.argsPattern === undefined),
  );
  return deciding !== undefined && deciding.verdict !== "deny";
};

/** Each toolset with at least one granted tool, in registry order. */
export function grantedToolsets(policy: Policy, tools: readonly ITool[]): readonly string[] {
  return [...new Set(tools.filter((t) => isGranted(policy, t)).map((t) => t.toolset))];
}

/** What a toolset is for: its built-in description, or (an MCP server) its tools' descriptions, one per line. */
export function describeToolset(
  name: string,
  tools: readonly ITool[],
  descriptions: Readonly<Record<string, string>>,
): string {
  return (
    descriptions[name] ??
    tools
      .filter((t) => t.toolset === name)
      .map((t) => t.description)
      .join("\n")
  );
}

const byToolsetThenName = (a: ITool, b: ITool): number =>
  a.toolset === b.toolset ? a.name.localeCompare(b.name) : a.toolset.localeCompare(b.toolset);

/**
 * The tools the model is told about: those the Grant allows or asks for, narrowed to the selected
 * toolsets, sorted by toolset then name so an unchanged set gives an identical (cacheable) prefix.
 */
export function offeredTools(
  policy: Policy,
  tools: readonly ITool[],
  selection: ToolSelection,
): readonly ToolSpec[] {
  const { toolsets } = selection;
  return tools
    .filter(
      (tool) => isGranted(policy, tool) && (toolsets === null || toolsets.includes(tool.toolset)),
    )
    .toSorted(byToolsetThenName)
    .map(({ name, description, parameters }) => ({ name, description, parameters }));
}
