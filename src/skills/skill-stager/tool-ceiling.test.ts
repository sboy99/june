import { expect, test } from "bun:test";

import type { Policy, ToolRule } from "@june/core";

import { ToolCeiling } from "./tool-ceiling.ts";

const unattendedPolicy = {
  principal: "scheduler",
  grant: [{ tool: "files.read", verdict: "allow" }],
} as unknown as Policy;

const ceilings = new ToolCeiling({
  unattendedPolicy,
  intersectGrants: (a, b) => a.filter((r) => b.some((o) => o.tool === r.tool)),
});

test("outside lists ceiling tools the grant lacks or denies", () => {
  const grant: readonly ToolRule[] = [
    { tool: "files.read", verdict: "allow" },
    { tool: "shell.run", verdict: "deny" },
    { tool: "web.get", verdict: "allow", argsPattern: "example.com" },
  ];

  expect(ceilings.outside(grant, ["files.read", "shell.run", "web.get", "mail.send"])).toEqual([
    "shell.run",
    "web.get",
    "mail.send",
  ]);
});

test("outside is empty when every ceiling tool is allowed", () => {
  expect(ceilings.outside([{ tool: "files.read", verdict: "allow" }], ["files.read"])).toEqual([]);
});

test("narrow keeps the unattended policy but swaps its grant for the intersection", () => {
  const narrowed = ceilings.narrow(["files.read", "mail.send"]);

  expect(narrowed.principal).toBe("scheduler");
  expect(narrowed.grant).toEqual([{ tool: "files.read", verdict: "allow" }]);
});
