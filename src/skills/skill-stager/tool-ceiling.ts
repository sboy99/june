import type { Policy, ToolRule } from "@june/core";

import type { SkillStagerDeps } from "./types.ts";

/** Checks a Skill's Tool ceiling against a Grant and narrows the Unattended Policy to it. */
export class ToolCeiling {
  constructor(
    private readonly deps: Pick<SkillStagerDeps, "unattendedPolicy" | "intersectGrants">,
  ) {}

  /** The ceiling's tools the Grant does not cover. A tool is covered when its whole-tool rule is not a deny. */
  public outside(grant: readonly ToolRule[], ceiling: readonly string[]): readonly string[] {
    return ceiling.filter((tool) => {
      const rule = grant.find((r) => r.tool === tool && r.argsPattern === undefined);
      return rule === undefined || rule.verdict === "deny";
    });
  }

  /** The Unattended Grant narrowed to the ceiling: a Skill can only narrow, never widen. */
  public narrow(ceiling: readonly string[]): Policy {
    const ceilingGrant: readonly ToolRule[] = ceiling.map((tool) => ({ tool, verdict: "allow" }));
    return {
      ...this.deps.unattendedPolicy,
      grant: this.deps.intersectGrants(this.deps.unattendedPolicy.grant, ceilingGrant),
    };
  }
}
