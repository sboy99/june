import type { ToolRule } from "@june/core";

import { intersectGrants } from "./intersect-grants.ts";

/**
 * The Grant while a Skill is in context: the Policy Grant intersected with the Skill's Tool ceiling.
 * A ceiling can only narrow: a tool the Policy does not grant stays ungranted, and ask stays ask.
 */
export function narrowToCeiling(
  grant: readonly ToolRule[],
  toolCeiling: readonly string[],
): readonly ToolRule[] {
  return intersectGrants(
    grant,
    toolCeiling.map((tool): ToolRule => ({ tool, verdict: "allow" })),
  );
}
