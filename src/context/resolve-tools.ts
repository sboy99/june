import { SKILL_TOOLS } from "@june/core";
import type { NarrowToCeiling, Policy, SkillMatch, ToolSelection } from "@june/core";

/** The Policy and selection a Loop runs with once Skill and tool matching are both done. */
export interface ResolvedTools {
  readonly policy: Policy;
  readonly selection: ToolSelection;
}

/**
 * "Skill wins": with a Skill injected, the Grant narrows to its Tool ceiling (never widens) and the
 * ceiling decides the toolsets, so the matched selection is set aside. Without one, both pass through.
 */
export function resolveTools(
  policy: Policy,
  selection: ToolSelection,
  skill: SkillMatch | undefined,
  narrow: NarrowToCeiling,
): ResolvedTools {
  if (!skill) return { policy, selection };
  return {
    policy: { ...policy, grant: narrow(policy.grant, skill.toolCeiling) },
    selection: SKILL_TOOLS,
  };
}
