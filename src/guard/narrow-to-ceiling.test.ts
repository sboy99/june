import { expect, test } from "bun:test";

import type { ToolRule } from "@june/core";

import { narrowToCeiling } from "./narrow-to-ceiling.ts";

const verdictOf = (grant: readonly ToolRule[], tool: string) =>
  grant.find((r) => r.tool === tool && !r.argsPattern)?.verdict;

const policyGrant: ToolRule[] = [
  { tool: "files_read", verdict: "allow" },
  { tool: "shell", verdict: "ask" },
  { tool: "browser", verdict: "allow" },
];

test("a tool outside the ceiling is not granted", () => {
  const grant = narrowToCeiling(policyGrant, ["files_read"]);
  expect(verdictOf(grant, "files_read")).toBe("allow");
  expect(verdictOf(grant, "browser")).toBeUndefined();
  expect(verdictOf(grant, "shell")).toBeUndefined();
});

test("a ceiling never widens the Grant: a tool the Policy lacks stays ungranted and ask stays ask", () => {
  const grant = narrowToCeiling(policyGrant, ["shell", "web_fetch"]);
  expect(verdictOf(grant, "web_fetch")).toBeUndefined();
  expect(verdictOf(grant, "shell")).toBe("ask");
});

test("an empty ceiling grants nothing, and hard-deny patterns survive", () => {
  const withDeny: ToolRule[] = [
    { tool: "shell", argsPattern: "rm -rf", verdict: "deny" },
    ...policyGrant,
  ];
  expect(narrowToCeiling(policyGrant, [])).toEqual([]);
  expect(narrowToCeiling(withDeny, ["shell"])[0]).toEqual({
    tool: "shell",
    argsPattern: "rm -rf",
    verdict: "deny",
  });
});
