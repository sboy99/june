import type { ITool, Policy, ToolSelection, ToolSpec } from "@june/core";

/** True when the Grant allows or asks for the tool. A tool outside the Grant is never offered. */
export const isGranted = (policy: Policy, tool: ITool): boolean =>
  policy.grant.some((rule) => rule.tool === tool.name && rule.verdict !== "deny");

const byToolsetThenName = (a: ITool, b: ITool): number =>
  a.toolset === b.toolset ? a.name.localeCompare(b.name) : a.toolset.localeCompare(b.toolset);

/**
 * The tools the model is told about: those the Grant allows or asks for, narrowed to the selected
 * toolsets, sorted by toolset then name so an unchanged set gives an identical (cacheable) prefix.
 */
export function offeredTools(policy: Policy, tools: readonly ITool[], selection: ToolSelection): readonly ToolSpec[] {
  const { toolsets } = selection;
  return tools
    .filter((tool) => isGranted(policy, tool) && (toolsets === null || toolsets.includes(tool.toolset)))
    .toSorted(byToolsetThenName)
    .map(({ name, description, parameters }) => ({ name, description, parameters }));
}
