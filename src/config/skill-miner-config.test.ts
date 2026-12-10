import { expect, test } from "bun:test";

import { loadSkillMinerConfig } from "./skill-miner-config.ts";

test("defaults to at least 3 Tool calls for a candidate Loop", () => {
  expect(loadSkillMinerConfig({})).toEqual({ minToolCalls: 3 });
});

test("reads JUNE_SKILL_MIN_TOOL_CALLS, treating blank as unset", () => {
  expect(loadSkillMinerConfig({ JUNE_SKILL_MIN_TOOL_CALLS: "5" })).toEqual({ minToolCalls: 5 });
  expect(loadSkillMinerConfig({ JUNE_SKILL_MIN_TOOL_CALLS: "" })).toEqual({ minToolCalls: 3 });
});

test("fails naming the bad variable without echoing its value", () => {
  expect(() => loadSkillMinerConfig({ JUNE_SKILL_MIN_TOOL_CALLS: "0" })).toThrow(
    new Error("Invalid configuration: JUNE_SKILL_MIN_TOOL_CALLS"),
  );
});
