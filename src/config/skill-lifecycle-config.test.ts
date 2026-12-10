import { expect, test } from "bun:test";

import { loadSkillLifecycleConfig } from "./skill-lifecycle-config.ts";

test("defaults to 10 injections and a 0.3 bad-Feedback rate", () => {
  expect(loadSkillLifecycleConfig({})).toEqual({ minInjections: 10, maxBadRate: 0.3 });
});

test("reads both limits from the environment", () => {
  expect(
    loadSkillLifecycleConfig({
      JUNE_SKILL_DEPRECATE_MIN_INJECTIONS: "4",
      JUNE_SKILL_DEPRECATE_BAD_RATE: "0.5",
    }),
  ).toEqual({
    minInjections: 4,
    maxBadRate: 0.5,
  });
});

test("rejects a rate outside 0 to 1 and a zero count, naming the variable only", () => {
  expect(() => loadSkillLifecycleConfig({ JUNE_SKILL_DEPRECATE_BAD_RATE: "1.5" })).toThrow(
    "Invalid configuration: JUNE_SKILL_DEPRECATE_BAD_RATE",
  );
  expect(() => loadSkillLifecycleConfig({ JUNE_SKILL_DEPRECATE_MIN_INJECTIONS: "0" })).toThrow(
    "JUNE_SKILL_DEPRECATE_MIN_INJECTIONS",
  );
});
