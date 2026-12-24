import { expect, test } from "bun:test";

import type { SkillMatch } from "./matchers.ts";
import type { Policy, ToolRule } from "./policy.ts";
import { resolveTools } from "./resolve-tools.ts";
import { SKILL_TOOLS } from "./toolset.ts";
import type { ToolSelection } from "./toolset.ts";

const policy: Policy = {
  principal: "user",
  grant: [
    { tool: "files.read", verdict: "allow" },
    { tool: "shell", verdict: "ask" },
  ],
  budgets: { maxSteps: 1, maxTokens: 1, maxCostUsd: 1, maxWallMs: 1, approvalTimeoutMs: 1 },
};
const matched: ToolSelection = { mode: "matched", toolsets: ["files", "web"] };
const skill: SkillMatch = {
  name: "weekly-report",
  version: 2,
  toolCeiling: ["files.read"],
  similarity: 0.9,
};
/** Keeps the rules whose tool the ceiling names: enough to see the ceiling was applied. */
const narrow = (grant: readonly ToolRule[], ceiling: readonly string[]): readonly ToolRule[] =>
  grant.filter((r) => ceiling.includes(r.tool));

test("without a Skill the Policy and the matched selection pass through unchanged", () => {
  const resolved = resolveTools(policy, matched, undefined, narrow);

  expect(resolved).toEqual({ policy, selection: matched });
});

test("with a Skill the Grant narrows to its Tool ceiling and the ceiling decides the toolsets", () => {
  const resolved = resolveTools(policy, matched, skill, narrow);

  expect(resolved.selection).toEqual(SKILL_TOOLS);
  expect(resolved.policy.grant).toEqual([{ tool: "files.read", verdict: "allow" }]);
  expect(resolved.policy.budgets).toEqual(policy.budgets);
  expect(policy.grant).toHaveLength(2);
});

test("without a Skill or a matched selection the Loop gets no selection", () => {
  const resolved = resolveTools(policy, undefined, undefined, narrow);

  expect(resolved.selection).toBeUndefined();
});
