import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";

import { loadConfig } from "./config.ts";

const BUDGET_VARIABLES = [
  "JUNE_LOOP_MAX_STEPS",
  "JUNE_LOOP_MAX_TOKENS",
  "JUNE_LOOP_MAX_COST_USD",
  "JUNE_LOOP_MAX_WALL_MS",
  "JUNE_APPROVAL_TIMEOUT_MS",
];

test("budgets default to the spec values", () => {
  expect(loadConfig({}).budgets).toEqual({
    maxSteps: 12,
    maxTokens: 60_000,
    maxCostUsd: 0.5,
    maxWallMs: 120_000,
    approvalTimeoutMs: 300_000,
  });
});

test("env overrides each budget", () => {
  const budgets = loadConfig({
    JUNE_LOOP_MAX_STEPS: "3",
    JUNE_LOOP_MAX_TOKENS: "100",
    JUNE_LOOP_MAX_COST_USD: "0.05",
    JUNE_LOOP_MAX_WALL_MS: "2000",
    JUNE_APPROVAL_TIMEOUT_MS: "500",
  }).budgets;
  expect(budgets).toEqual({
    maxSteps: 3,
    maxTokens: 100,
    maxCostUsd: 0.05,
    maxWallMs: 2000,
    approvalTimeoutMs: 500,
  });
});

test.each(BUDGET_VARIABLES)("rejects a bad %s and names it without echoing the value", (name) => {
  for (const value of ["0", "-1", "abc"]) {
    expect(() => loadConfig({ [name]: value })).toThrow(new RegExp(name));
  }
  expect(() => loadConfig({ [name]: "abc-secret" })).not.toThrow(/abc-secret/);
});

test("a step budget must be a whole number", () => {
  expect(() => loadConfig({ JUNE_LOOP_MAX_STEPS: "1.5" })).toThrow(/JUNE_LOOP_MAX_STEPS/);
});

test("every budget variable is documented in .env.example and the README", () => {
  const root = `${import.meta.dir}/../..`;
  const example = readFileSync(`${root}/.env.example`, "utf8");
  const readme = readFileSync(`${root}/README.md`, "utf8");
  for (const name of BUDGET_VARIABLES) {
    expect(example).toContain(name);
    expect(readme).toContain(name);
  }
});
