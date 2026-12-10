import { expect, test } from "bun:test";

import { ALL_TOOLS } from "@june/core";
import type { ITool, Policy } from "@june/core";

import { ToolOffering } from "./tool-offering.ts";

const tool = (name: string, toolset: string): ITool => ({
  name,
  toolset,
  description: name,
  risk: "low",
  parameters: {},
  execute: async () => ({ ok: true, output: "" }),
});
const policy: Policy = {
  principal: "user",
  grant: [{ tool: "files.read", verdict: "allow" }],
  budgets: { maxSteps: 1, maxTokens: 1, maxCostUsd: 1, maxWallMs: 1, approvalTimeoutMs: 1 },
};
const runtime = { list: () => [tool("files.read", "files"), tool("shell", "exec")] };

test("offer lists the granted tools only", () => {
  const offering = new ToolOffering(runtime, undefined, {});

  const { specs, tokens } = offering.offer(policy, { selection: ALL_TOOLS, count: 0 });

  expect(specs.map((s) => s.name)).toEqual(["files.read"]);
  expect(tokens).toBeGreaterThan(0);
});

test("select offers every granted tool when there is no selector", async () => {
  const offering = new ToolOffering(runtime, undefined, {});

  const selection = await offering.select(policy, { text: "hi" }, { traceId: "t" } as never);

  expect(selection).toBe(ALL_TOOLS);
});
