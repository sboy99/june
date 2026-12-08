import { expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Budgets } from "@june/core";
import { loadConfig } from "./config.ts";
import { defaultUserPolicy, loadPolicies, loadPolicyFile, parsePolicy } from "./policy.ts";

const budgets: Budgets = loadConfig({}).budgets;

test("budgets come from config and rules do not", () => {
  const policy = defaultUserPolicy(loadConfig({ JUNE_LOOP_MAX_STEPS: "2" }).budgets);
  expect(policy.budgets.maxSteps).toBe(2);
  expect(policy.grant).toEqual(defaultUserPolicy(budgets).grant);
});

test("env variables cannot change rules", () => {
  const policies = loadPolicies(
    loadConfig({ JUNE_POLICY: '{"grant":[]}', JUNE_TOOL_RULES: "shell=allow", JUNE_LOOP_MAX_STEPS: "7" }),
  );
  expect(policies.user?.grant).toEqual(defaultUserPolicy(budgets).grant);
  expect(policies.user?.budgets.maxSteps).toBe(7);
});

test("loadPolicies returns a validated user Policy", () => {
  expect(loadPolicies(loadConfig({})).user).toEqual(defaultUserPolicy(budgets));
});

test("parsePolicy round-trips a valid Policy", () => {
  const policy = defaultUserPolicy(budgets);
  expect(parsePolicy(JSON.parse(JSON.stringify(policy)))).toEqual(policy);
});

test.each([
  ["not an object", "nope", /policy/i],
  ["unknown principal", { principal: "root", grant: [], budgets }, /principal/],
  ["bad verdict", { principal: "user", grant: [{ tool: "x", verdict: "maybe" }], budgets }, /grant\.0\.verdict/],
  ["empty tool", { principal: "user", grant: [{ tool: "", verdict: "allow" }], budgets }, /grant\.0\.tool/],
  [
    "bad regex",
    { principal: "user", grant: [{ tool: "x", argsPattern: "(", verdict: "deny" }], budgets },
    /grant\.0\.argsPattern/,
  ],
  ["non-positive budget", { principal: "user", grant: [], budgets: { ...budgets, maxSteps: 0 } }, /budgets\.maxSteps/],
  ["missing budgets", { principal: "user", grant: [] }, /budgets/],
])("parsePolicy rejects %s with a clear error", (_label, raw, message) => {
  expect(() => parsePolicy(raw)).toThrow(/^Invalid policy/);
  expect(() => parsePolicy(raw)).toThrow(message);
});

test("loadPolicyFile fails clearly on a missing, malformed or invalid file", async () => {
  const dir = mkdtempSync(join(tmpdir(), "policy-"));
  await expect(loadPolicyFile(join(dir, "none.json"))).rejects.toThrow(/Invalid policy file.*none\.json/);
  writeFileSync(join(dir, "bad.json"), "{not json");
  await expect(loadPolicyFile(join(dir, "bad.json"))).rejects.toThrow(/Invalid policy file.*not valid JSON/);
  writeFileSync(join(dir, "wrong.json"), JSON.stringify({ principal: "user", grant: "x", budgets }));
  await expect(loadPolicyFile(join(dir, "wrong.json"))).rejects.toThrow(/Invalid policy file.*grant/);
});

test("loadPolicyFile returns a valid Policy", async () => {
  const dir = mkdtempSync(join(tmpdir(), "policy-"));
  const policy = defaultUserPolicy(budgets);
  writeFileSync(join(dir, "ok.json"), JSON.stringify(policy));
  expect(await loadPolicyFile(join(dir, "ok.json"))).toEqual(policy);
});
