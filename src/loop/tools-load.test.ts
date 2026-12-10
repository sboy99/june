import { expect, test } from "bun:test";

import { ALL_TOOLS } from "@june/core";
import type { ITool, Policy, ToolRule } from "@june/core";

import {
  heldBackToolsets,
  isLoadGranted,
  loadToolset,
  MAX_TOOL_LOADS,
  TOOLS_LOAD,
  toolsLoadSpec,
  withLoadRule,
} from "./tools-load.ts";

const tool = (name: string, toolset: string, description = name): ITool => ({
  name,
  toolset,
  description,
  risk: "low",
  parameters: {},
  execute: async () => ({ ok: true, output: "" }),
});

const TOOLS = [
  tool("files.read", "files"),
  tool("shell", "exec"),
  tool("browser", "web"),
  tool("mcp.weather.forecast", "weather", "Weather forecast for a city.\nRain and sun."),
  tool("mcp.weather.alerts", "weather", "Storm alerts."),
];
const policy = (rules: readonly ToolRule[]): Policy => ({
  principal: "user",
  grant: rules,
  budgets: { maxSteps: 1, maxTokens: 1, maxCostUsd: 1, maxWallMs: 1, approvalTimeoutMs: 1 },
});
const allow = (...names: string[]): ToolRule[] => names.map((t) => ({ tool: t, verdict: "allow" }));
const DESCRIPTIONS = {
  files: "Files: read files.",
  exec: "Shell: run commands.",
  web: "Web: browse.",
};
const filesOnly = { mode: "matched", toolsets: ["files"] } as const;

test("held back: granted toolsets outside the selection, sorted; never one outside the Grant", () => {
  const granted = policy([
    ...allow("files.read", "shell", "mcp.weather.forecast"),
    { tool: "browser", verdict: "deny" },
  ]);

  expect(heldBackToolsets(granted, TOOLS, filesOnly)).toEqual(["exec", "weather"]);
  expect(heldBackToolsets(granted, TOOLS, ALL_TOOLS)).toEqual([]);
});

test("the implicit tools.load rule comes last, so a Policy's own tools.load rule decides first", () => {
  const own: ToolRule = { tool: TOOLS_LOAD, verdict: "deny" };

  expect(withLoadRule([own])).toEqual([own, { tool: TOOLS_LOAD, verdict: "allow" }]);
  expect(isLoadGranted(policy(allow("files.read")))).toBe(true);
  expect(isLoadGranted(policy([own, ...allow("files.read")]))).toBe(false);
});

test("the tools.load spec lists each held-back toolset on one line, MCP servers described by their tools", () => {
  const spec = toolsLoadSpec(["exec", "weather"], TOOLS, DESCRIPTIONS);

  expect(spec.name).toBe(TOOLS_LOAD);
  const lines = spec.description.split("\n").filter((l) => l.startsWith("- "));
  expect(lines).toEqual([
    "- exec: Shell: run commands.",
    "- weather: Weather forecast for a city. Rain and sun. Storm alerts.",
  ]);
  expect(spec.parameters).toMatchObject({
    properties: { toolset: { enum: ["exec", "weather"] } },
    required: ["toolset"],
  });
});

test("loading a held-back toolset adds it to the selection", () => {
  const outcome = loadToolset({ toolset: "exec" }, ["exec", "weather"], filesOnly, 0);

  expect(outcome.loaded).toBe("exec");
  expect(outcome.selection.toolsets).toEqual(["files", "exec"]);
  expect(outcome.result.ok).toBe(true);
});

test("a toolset not held back (offered, outside the Grant or unknown) is refused and the selection is unchanged", () => {
  for (const toolset of ["files", "web", "nope", 42]) {
    const outcome = loadToolset({ toolset }, ["exec"], filesOnly, 0);

    expect(outcome.loaded).toBeUndefined();
    expect(outcome.selection).toBe(filesOnly);
    expect(outcome.result.ok).toBe(false);
  }
});

test(`a load past the cap of ${MAX_TOOL_LOADS} is refused`, () => {
  const outcome = loadToolset({ toolset: "exec" }, ["exec"], filesOnly, MAX_TOOL_LOADS);

  expect(outcome.loaded).toBeUndefined();
  expect(outcome.result).toEqual({ ok: false, output: expect.stringContaining("limit") });
});
