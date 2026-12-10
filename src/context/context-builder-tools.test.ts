import { expect, test } from "bun:test";

import { estimateToolSpecsTokens } from "@june/core";
import type {
  Envelope,
  ISkillMatcher,
  IToolMatcher,
  IToolOffer,
  Message,
  Policy,
  ToolRule,
  ToolSelection,
  ToolSpec,
} from "@june/core";

import { ContextBuilder, type ContextBuilderDeps } from "./context-builder.ts";
import { SoulProvider } from "./soul-provider.ts";

const envelope: Envelope = { userId: "u1", sessionId: "s1", traceId: "t", principal: "user" };
const policy: Policy = {
  principal: "user",
  grant: [
    { tool: "files.read", verdict: "allow" },
    { tool: "web.fetch", verdict: "allow" },
  ],
  budgets: { maxSteps: 1, maxTokens: 1, maxCostUsd: 1, maxWallMs: 1, approvalTimeoutMs: 1 },
};
const spec = (name: string): ToolSpec => ({
  name,
  description: `the ${name} tool`,
  parameters: { type: "object" },
});

/** One spec per granted tool, narrowed to the selected toolsets (a tool's toolset is its name's prefix). */
const toolOffer: Pick<IToolOffer, "offeredSpecs"> = {
  offeredSpecs: (p, selection) =>
    p.grant
      .filter(
        (r) => !selection?.toolsets || selection.toolsets.includes(r.tool.split(".")[0] ?? ""),
      )
      .map((r) => spec(r.tool)),
};
const matching = (selection: ToolSelection): IToolMatcher => ({ select: async () => selection });
const narrowToCeiling = (
  grant: readonly ToolRule[],
  ceiling: readonly string[],
): readonly ToolRule[] => grant.filter((r) => ceiling.includes(r.tool));

const message = (role: Message["role"], content: string): Message => ({
  id: crypto.randomUUID(),
  sessionId: "s1",
  userId: "u1",
  role,
  kind: "chat",
  content,
  redactions: [],
  partial: false,
  traceId: "t",
  createdAt: "2026-01-01T00:00:00.000Z",
});

async function builder(deps: Partial<ContextBuilderDeps> = {}): Promise<ContextBuilder> {
  const soul = await SoulProvider.load("p.md", async () => "SOUL");
  return new ContextBuilder({
    soul,
    window: { windowTokens: 1000, reserveTokens: 0 },
    toolOffer,
    narrowToCeiling,
    ...deps,
  });
}

const turn = { envelope, policy, toolQuery: { text: "read my notes" } };

test("the offered tool definitions are counted in the budget, and what selection held back is reported", async () => {
  const built = await (
    await builder({ toolMatcher: matching({ mode: "matched", toolsets: ["files"] }) })
  ).build([], "read my notes", turn);

  const offered = estimateToolSpecsTokens([spec("files.read")]);
  const granted = estimateToolSpecsTokens([spec("files.read"), spec("web.fetch")]);
  expect(built.tools?.specs.map((s) => s.name)).toEqual(["files.read"]);
  expect(built.tools?.selection).toEqual({ mode: "matched", toolsets: ["files"] });
  expect(built.budget.tokens.tools).toBe(offered);
  expect(built.budget.toolsSavedTokens).toBe(granted - offered);
});

test("the offered tool definitions come out of the history budget", async () => {
  const history = [message("user", "aaaaaaaa"), message("assistant", "bbbbbbbb")];
  const toolTokens = estimateToolSpecsTokens([spec("files.read"), spec("web.fetch")]);
  const soulAndMessage = 1 + 1;
  const window = { windowTokens: soulAndMessage + toolTokens + 3, reserveTokens: 0 };

  const withTools = await (await builder({ window })).build(history, "q", turn);
  const withoutTools = await (await builder({ window })).build(history, "q", { envelope });

  expect(withoutTools.messages.map((m) => m.content)).toContain("aaaaaaaa");
  expect(withTools.messages.map((m) => m.content)).not.toContain("aaaaaaaa");
  expect(withTools.historyBudget).toBe(3);
});

test("Skill wins: with a Skill injected the Grant narrows to its ceiling and the ceiling decides the toolsets", async () => {
  const match = { name: "notes", version: 1, toolCeiling: ["files.read"], similarity: 0.9 };
  const skillMatcher: ISkillMatcher = {
    match: async () => ({ match, block: '<skill name="notes" guidance="true">x</skill>' }),
  };

  const built = await (
    await builder({ skillMatcher, toolMatcher: matching({ mode: "matched", toolsets: ["web"] }) })
  ).build([], "read my notes", turn);

  expect(built.skill).toEqual(match);
  expect(built.tools?.selection).toEqual({ mode: "skill", toolsets: null });
  expect(built.tools?.policy.grant).toEqual([{ tool: "files.read", verdict: "allow" }]);
  expect(built.tools?.specs.map((s) => s.name)).toEqual(["files.read"]);
});

test("a throwing tool matcher is told through warn and every granted tool is offered", async () => {
  const warnings: string[] = [];
  const toolMatcher: IToolMatcher = {
    select: async () => Promise.reject(new Error("embedder down")),
  };

  const built = await (
    await builder({ toolMatcher, warn: (m) => warnings.push(m) })
  ).build([], "read my notes", turn);

  expect(warnings).toEqual(["context.tools failed: Error: embedder down"]);
  expect(built.tools?.selection).toEqual({ mode: "fallback", toolsets: null });
  expect(built.tools?.specs.map((s) => s.name)).toEqual(["files.read", "web.fetch"]);
});

test("each matcher is replaceable: the tool matcher gets the Turn's Policy and query, the Skill matcher the user and message", async () => {
  const toolCalls: unknown[] = [];
  const skillCalls: unknown[] = [];
  const toolMatcher: IToolMatcher = {
    select: async (p, query, scope) => {
      toolCalls.push({ grant: p.grant.length, query, traceId: scope.traceId });
      return { mode: "matched", toolsets: ["web"] };
    },
  };
  const skillMatcher: ISkillMatcher = {
    match: async (userId, text) => {
      skillCalls.push({ userId, text });
      return null;
    },
  };
  const toolQuery = { text: "read my notes", previous: "hello", calledTools: ["web.fetch"] };

  const built = await (
    await builder({ skillMatcher, toolMatcher })
  ).build([], "read my notes", { ...turn, toolQuery });

  expect(toolCalls).toEqual([{ grant: 2, query: toolQuery, traceId: "t" }]);
  expect(skillCalls).toEqual([{ userId: "u1", text: "read my notes" }]);
  expect(built.skill).toBeUndefined();
  expect(built.tools?.specs.map((s) => s.name)).toEqual(["web.fetch"]);
});

test("the next Turn is sized for the largest offer the Policy allows", async () => {
  const caps = { userMessageTokens: 0, toneTokens: 0, skillTokens: 0 };
  const everyGrantedTool = estimateToolSpecsTokens([spec("files.read"), spec("web.fetch")]);

  const built = await (
    await builder({
      nextTurnCaps: caps,
      toolMatcher: matching({ mode: "matched", toolsets: ["files"] }),
    })
  ).build([], "q", turn);

  expect(built.nextHistoryBudget).toBe(1000 - 1 - everyGrantedTool);
});
