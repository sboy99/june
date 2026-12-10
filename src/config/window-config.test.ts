import { expect, test } from "bun:test";

import { ConfigError } from "@june/errors";

import { DEFAULT_MODEL_INFO } from "./model-info.ts";
import { assertWindowsFit, loadWindowConfig, resolveTierWindows } from "./window-config.ts";

const TABLE = {
  big: { windowTokens: 128_000, inputPerMillion: 1, outputPerMillion: 2 },
  mid: { windowTokens: 64_000, inputPerMillion: 1, outputPerMillion: 2 },
};

function resolve(
  models: { main: string; small: string; fallback?: string },
  env: Record<string, string> = {},
) {
  const warnings: string[] = [];
  const windows = resolveTierWindows(models, loadWindowConfig(env), TABLE, (m) => warnings.push(m));
  return { windows, warnings };
}

test("the reserve defaults to 4000 and is read from JUNE_LLM_OUTPUT_RESERVE_TOKENS", () => {
  expect(loadWindowConfig({}).reserveTokens).toBe(4000);
  expect(loadWindowConfig({ JUNE_LLM_OUTPUT_RESERVE_TOKENS: "2000" }).reserveTokens).toBe(2000);
  expect(loadWindowConfig({ JUNE_LLM_OUTPUT_RESERVE_TOKENS: "" }).reserveTokens).toBe(4000);
});

test.each([
  "JUNE_LLM_OUTPUT_RESERVE_TOKENS",
  "JUNE_LLM_WINDOW_TOKENS_MAIN",
  "JUNE_LLM_WINDOW_TOKENS_SMALL",
  "JUNE_LLM_WINDOW_TOKENS_FALLBACK",
])("a non-positive %s is a ConfigError naming it", (name) => {
  expect(() => loadWindowConfig({ [name]: "0" })).toThrow(ConfigError);
  try {
    loadWindowConfig({ [name]: "-5" });
  } catch (error) {
    expect((error as ConfigError).variables).toEqual([name]);
  }
});

test("a listed model gets its table window and the reserve", () => {
  const { windows, warnings } = resolve({ main: "big", small: "mid" });

  expect(windows.main).toMatchObject({ windowTokens: 128_000, reserveTokens: 4000 });
  expect(windows.small).toMatchObject({ windowTokens: 64_000, reserveTokens: 4000 });
  expect(warnings).toEqual([]);
});

test("the env override beats the table", () => {
  const { windows } = resolve(
    { main: "big", small: "mid" },
    { JUNE_LLM_WINDOW_TOKENS_MAIN: "50000" },
  );

  expect(windows.main.windowTokens).toBe(50_000);
  expect(windows.main.variable).toBe("JUNE_LLM_WINDOW_TOKENS_MAIN");
});

test("an unknown model gets 32000 and exactly one warning, even when two Tiers use it", () => {
  const { windows, warnings } = resolve({ main: "mystery", small: "mystery" });

  expect(windows.main.windowTokens).toBe(32_000);
  expect(windows.small.windowTokens).toBe(32_000);
  expect(warnings).toHaveLength(1);
  expect(warnings[0]).toContain("mystery");
});

test("an overridden unknown model is not warned about", () => {
  const { warnings } = resolve(
    { main: "mystery", small: "big" },
    { JUNE_LLM_WINDOW_TOKENS_MAIN: "16000" },
  );

  expect(warnings).toEqual([]);
});

test("each Tier budgets against the smaller of its model's and the Fallback model's window", () => {
  const { windows } = resolve({ main: "big", small: "big", fallback: "mid" });

  expect(windows.main.windowTokens).toBe(64_000);
  expect(windows.main.variable).toBe("JUNE_LLM_WINDOW_TOKENS_FALLBACK");
  expect(windows.small.windowTokens).toBe(64_000);
});

test("a Fallback with a larger window leaves the Tier window alone", () => {
  const { windows } = resolve({ main: "mid", small: "mid", fallback: "big" });

  expect(windows.main.windowTokens).toBe(64_000);
  expect(windows.main.variable).toBe("JUNE_LLM_WINDOW_TOKENS_MAIN");
});

test("the checked-in table lists a window and prices for every model", () => {
  for (const info of Object.values(DEFAULT_MODEL_INFO)) {
    expect(info.windowTokens).toBeGreaterThan(0);
    expect(info.inputPerMillion).toBeGreaterThanOrEqual(0);
    expect(info.outputPerMillion).toBeGreaterThanOrEqual(0);
  }
  expect(DEFAULT_MODEL_INFO["gpt-4o"]).toEqual({
    windowTokens: 128_000,
    inputPerMillion: 2.5,
    outputPerMillion: 10,
  });
});

test("a window that holds reserve, Soul, pinned tools and 2000 tokens of history passes", () => {
  const { windows } = resolve(
    { main: "x", small: "x" },
    { JUNE_LLM_WINDOW_TOKENS_MAIN: "7000", JUNE_LLM_WINDOW_TOKENS_SMALL: "7000" },
  );

  expect(() => assertWindowsFit(windows, { soulTokens: 500, pinnedToolTokens: 500 })).not.toThrow();
});

test("a window too small fails with a ConfigError naming the window and reserve variables", () => {
  const { windows } = resolve(
    { main: "big", small: "big" },
    { JUNE_LLM_WINDOW_TOKENS_MAIN: "6999" },
  );

  let caught: unknown;
  try {
    assertWindowsFit(windows, { soulTokens: 500, pinnedToolTokens: 500 });
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeInstanceOf(ConfigError);
  expect((caught as ConfigError).variables).toEqual([
    "JUNE_LLM_WINDOW_TOKENS_MAIN",
    "JUNE_LLM_OUTPUT_RESERVE_TOKENS",
  ]);
});
