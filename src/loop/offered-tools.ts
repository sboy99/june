import type { ITool, Policy, ToolSpec } from "@june/core";

/** The tools the model is told about: those the Grant allows or asks for. A tool outside the Grant is never offered. */
export function offeredTools(policy: Policy, tools: readonly ITool[]): readonly ToolSpec[] {
  return tools
    .filter((tool) => policy.grant.some((rule) => rule.tool === tool.name && rule.verdict !== "deny"))
    .map(({ name, description, parameters }) => ({ name, description, parameters }));
}
