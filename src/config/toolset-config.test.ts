import { expect, test } from "bun:test";

import { loadToolsetConfig, toolBudgetTokens } from "./toolset-config.ts";

test("defaults: threshold 0.17, three matched toolsets, tool budget 15 % of the window", () => {
  const config = loadToolsetConfig({});

  expect(config).toEqual({ threshold: 0.17, maxMatched: 3 });
  expect(toolBudgetTokens(config, 32_000)).toBe(4800);
});

test("JUNE_TOOL_TOKENS replaces the share of the window; blank counts as unset", () => {
  const config = loadToolsetConfig({
    JUNE_TOOLSET_THRESHOLD: "0.5",
    JUNE_TOOLSET_MAX: "1",
    JUNE_TOOL_TOKENS: "900",
  });

  expect(config).toEqual({ threshold: 0.5, maxMatched: 1, toolTokens: 900 });
  expect(toolBudgetTokens(config, 32_000)).toBe(900);
  expect(
    loadToolsetConfig({ JUNE_TOOLSET_THRESHOLD: "", JUNE_TOOLSET_MAX: "", JUNE_TOOL_TOKENS: "" }),
  ).toEqual({ threshold: 0.17, maxMatched: 3 });
});

test("a bad value names its variable", () => {
  expect(() => loadToolsetConfig({ JUNE_TOOLSET_THRESHOLD: "2" })).toThrow(
    "JUNE_TOOLSET_THRESHOLD",
  );
  expect(() => loadToolsetConfig({ JUNE_TOOLSET_MAX: "-1" })).toThrow("JUNE_TOOLSET_MAX");
  expect(() => loadToolsetConfig({ JUNE_TOOL_TOKENS: "0" })).toThrow("JUNE_TOOL_TOKENS");
});
