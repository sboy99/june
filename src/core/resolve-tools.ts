import type { NarrowToCeiling, SkillMatch } from "./matchers.ts";
import type { Policy } from "./policy.ts";
import { SKILL_TOOLS, type ToolSelection } from "./toolset.ts";

/** The Policy and selection a Loop runs with once Skill and tool matching are both done. */
export interface ResolvedTools<Selection = ToolSelection> {
  readonly policy: Policy;
  readonly selection: Selection;
}

/**
 * "Skill wins": with a Skill injected, the Grant narrows to its Tool ceiling (never widens) and the
 * ceiling decides the toolsets, so the matched selection is set aside. Without one, both pass through.
 */
export function resolveTools<Selection extends ToolSelection | undefined>(
  policy: Policy,
  selection: Selection,
  skill: SkillMatch | undefined,
  narrow: NarrowToCeiling,
): ResolvedTools<Selection | ToolSelection> {
  if (!skill) return { policy, selection };
  return {
    policy: { ...policy, grant: narrow(policy.grant, skill.toolCeiling) },
    selection: SKILL_TOOLS,
  };
}
