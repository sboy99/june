import { expect, test } from "bun:test";

import { ALL_TOOLS } from "@june/core";
import type { ITool, Policy, ToolRule } from "@june/core";

import { isGranted, offeredTools } from "./offered-tools.ts";

const tool = (name: string, toolset: string): ITool => ({
  name,
  toolset,
  description: name,
  risk: "low",
  parameters: {},
  execute: async () => ({ ok: true, output: "" }),
});

const TOOLS = [
  tool("shell", "exec"),
  tool("files.write", "files"),
  tool("browser", "web"),
  tool("files.read", "files"),
];
const policy = (rules: readonly ToolRule[]): Policy => ({
  principal: "user",
  grant: rules,
  budgets: { maxSteps: 1, maxTokens: 1, maxCostUsd: 1, maxWallMs: 1, approvalTimeoutMs: 1 },
});
const allow = (...names: string[]): ToolRule[] => names.map((t) => ({ tool: t, verdict: "allow" }));

test("every granted tool is offered, sorted by toolset then name so an unchanged set keeps its prefix", () => {
  const names = offeredTools(
    policy(allow("shell", "files.write", "browser", "files.read")),
    TOOLS,
    ALL_TOOLS,
  ).map((s) => s.name);

  expect(names).toEqual(["shell", "files.read", "files.write", "browser"]);
});

test("a selection offers only its toolsets, and never a tool outside the Grant", () => {
  const offered = offeredTools(
    policy([...allow("files.read", "browser"), { tool: "shell", verdict: "deny" }]),
    TOOLS,
    { mode: "matched", toolsets: ["files", "exec"] },
  );

  expect(offered.map((s) => s.name)).toEqual(["files.read"]);
});

test("a spec carries only what the model is told: name, description, parameters", () => {
  const [spec] = offeredTools(policy(allow("shell")), TOOLS, ALL_TOOLS);

  expect(spec).toEqual({ name: "shell", description: "shell", parameters: {} });
});

test("a deny rule ahead of an allow rule withholds the tool, as Gate 2's first match does; a pattern deny does not", () => {
  const grant = policy([
    { tool: "shell", verdict: "deny" },
    { tool: "browser", argsPattern: "evil", verdict: "deny" },
    ...allow("shell", "browser"),
  ]);

  expect(isGranted(grant, TOOLS[0]!)).toBe(false);
  expect(offeredTools(grant, TOOLS, ALL_TOOLS).map((s) => s.name)).toEqual(["browser"]);
});
