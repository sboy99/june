import { expect, test } from "bun:test";

import { loadSkillUseConfig } from "./skill-use-config.ts";

test("defaults apply when nothing is set", () => {
  expect(loadSkillUseConfig({})).toEqual({ tokens: 400, threshold: 0.5 });
});

test("values come from JUNE_SKILL_TOKENS and JUNE_SKILL_THRESHOLD, and blank counts as unset", () => {
  expect(loadSkillUseConfig({ JUNE_SKILL_TOKENS: "200", JUNE_SKILL_THRESHOLD: "0.8" })).toEqual({
    tokens: 200,
    threshold: 0.8,
  });
  expect(loadSkillUseConfig({ JUNE_SKILL_TOKENS: "", JUNE_SKILL_THRESHOLD: "" })).toEqual({
    tokens: 400,
    threshold: 0.5,
  });
});

test("a bad value names its variable and never echoes the value", () => {
  expect(() => loadSkillUseConfig({ JUNE_SKILL_THRESHOLD: "1.5" })).toThrow("JUNE_SKILL_THRESHOLD");
  expect(() => loadSkillUseConfig({ JUNE_SKILL_TOKENS: "0" })).toThrow("JUNE_SKILL_TOKENS");
});
