import { expect, test } from "bun:test";

import type { ToolRule } from "@june/core";

import { intersectGrants } from "./intersect-grants.ts";

const verdictOf = (grant: readonly ToolRule[], tool: string) =>
  grant.find((r) => r.tool === tool && !r.argsPattern)?.verdict;

test("a tool passes only if both Grants allow it", () => {
  const a: ToolRule[] = [
    { tool: "files.read", verdict: "allow" },
    { tool: "files.list", verdict: "allow" },
  ];
  const b: ToolRule[] = [{ tool: "files.read", verdict: "allow" }];
  const both = intersectGrants(a, b);
  expect(verdictOf(both, "files.read")).toBe("allow");
  expect(verdictOf(both, "files.list")).toBeUndefined();
});

test("a deny from either Grant wins, in either order", () => {
  const allow: ToolRule[] = [{ tool: "shell", verdict: "allow" }];
  const deny: ToolRule[] = [{ tool: "shell", verdict: "deny" }];
  expect(verdictOf(intersectGrants(allow, deny), "shell")).toBe("deny");
  expect(verdictOf(intersectGrants(deny, allow), "shell")).toBe("deny");
});

test("ask beats allow and deny beats ask", () => {
  const ask: ToolRule[] = [{ tool: "shell", verdict: "ask" }];
  const allow: ToolRule[] = [{ tool: "shell", verdict: "allow" }];
  const deny: ToolRule[] = [{ tool: "shell", verdict: "deny" }];
  expect(verdictOf(intersectGrants(ask, allow), "shell")).toBe("ask");
  expect(verdictOf(intersectGrants(ask, deny), "shell")).toBe("deny");
});

test("hard-deny patterns from either Grant survive and come first", () => {
  const a: ToolRule[] = [
    { tool: "shell", argsPattern: "rm", verdict: "deny" },
    { tool: "shell", verdict: "allow" },
  ];
  const b: ToolRule[] = [
    { tool: "shell", argsPattern: "sudo", verdict: "deny" },
    { tool: "shell", verdict: "allow" },
  ];
  const both = intersectGrants(a, b);
  expect(both.slice(0, 2)).toEqual([...a.slice(0, 1), ...b.slice(0, 1)]);
  expect(verdictOf(both, "shell")).toBe("allow");
});

test("a pattern-limited allow does not widen the intersection", () => {
  const a: ToolRule[] = [{ tool: "shell", argsPattern: "^ls", verdict: "allow" }];
  const b: ToolRule[] = [{ tool: "shell", verdict: "allow" }];
  expect(verdictOf(intersectGrants(a, b), "shell")).toBeUndefined();
});

test("the inputs are not mutated", () => {
  const a: readonly ToolRule[] = Object.freeze([{ tool: "x", verdict: "allow" as const }]);
  expect(() => intersectGrants(a, a)).not.toThrow();
});
