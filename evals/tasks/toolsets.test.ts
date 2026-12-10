import { afterEach, beforeEach, expect, test } from "bun:test";

import { defaultUserPolicy } from "@june/config";
import type { EmbeddingVersion, IEmbedder, IMcpClient, ModelRequest, SkillFiles } from "@june/core";
import { FakeEmbedder, FakeModelGateway, type FakeStep } from "@june/gateway";
import { JuneDb, SqliteMemoryRepository } from "@june/store";
import { McpTool } from "@june/tools";

import { createEvalApp, type EvalAppOptions } from "../support/eval-app.ts";

const USER = "toolsets-user";
const NOW = "2026-01-01T00:00:00.000Z";
const SHA = "1".repeat(40);
const USAGE = { type: "usage", model: "fake", usage: { inputTokens: 2, outputTokens: 2 } } as const;
const REPLY: readonly FakeStep[] = [{ type: "delta", text: "ok" }, USAGE];
const BUDGETS = {
  maxSteps: 12,
  maxTokens: 60_000,
  maxCostUsd: 0.5,
  maxWallMs: 120_000,
  approvalTimeoutMs: 300_000,
};
const FILES_QUERY = "read my notes files";
const WEB_QUERY = "browse websites online";
const SKILL_DESCRIPTION = "summarise the project notes into a weekly report";
/**
 * `FakeEmbedder` is a hashed bag of words: at 32 dimensions unrelated words collide often enough to
 * clear a 0.30 cosine. A wider vector keeps unrelated texts near 0, as a real embedder does.
 */
const TOOLSET_EVAL_VERSION: EmbeddingVersion = { model: "fake-embed", dim: 512 };

let db: JuneDb;
beforeEach(() => {
  db = JuneDb.open(":memory:");
});
afterEach(() => db.close());

const mcpClient: IMcpClient = {
  listTools: async () => [],
  callTool: async () => ({ text: "sunny", isError: false }),
  close: async () => {},
};
/** One MCP server, `weather`, with two tools: one toolset. */
const weatherTools = [
  new McpTool(
    "weather",
    {
      name: "forecast",
      description: "Weather forecast: rain, sun, temperature for a city.",
      inputSchema: { type: "object" },
    },
    mcpClient,
    8192,
  ),
  new McpTool(
    "weather",
    {
      name: "alerts",
      description: "Storm and weather alerts for a city.",
      inputSchema: { type: "object" },
    },
    mcpClient,
    8192,
  ),
];
const weatherPolicy = () => {
  const base = defaultUserPolicy(BUDGETS);
  return {
    ...base,
    grant: [
      { tool: "mcp.weather.forecast", verdict: "allow" as const },
      { tool: "mcp.weather.alerts", verdict: "allow" as const },
      ...base.grant,
    ],
  };
};

type Options = Partial<Pick<EvalAppOptions, "extraTools" | "policy" | "skillFiles">> & {
  readonly embedder?: IEmbedder;
};

/** Sends `messages` as consecutive Turns of one Session; returns each model request and the raw SSE. */
async function chat(
  steps: readonly (readonly FakeStep[])[],
  messages: readonly string[],
  options: Options = {},
) {
  const gateway = FakeModelGateway.steps(steps);
  const { embedder, ...rest } = options;
  const evalApp = await createEvalApp({
    db,
    userId: USER,
    gateway,
    ...rest,
    ...(embedder ? { memory: { embedder } } : {}),
  });
  await new SqliteMemoryRepository(db).setActiveVersion(TOOLSET_EVAL_VERSION);
  const created = await evalApp.app.request("/sessions", { method: "POST" });
  const { sessionId } = (await created.json()) as { sessionId: string };
  const raws: string[] = [];
  for (const content of messages) {
    const res = await evalApp.app.request(`/sessions/${sessionId}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ content }),
    });
    raws.push(await res.text());
  }
  return { ...evalApp, gateway, raws };
}

/** The selected tools; `tools.load`, offered while a toolset is held back, is covered by tools-load.test.ts. */
const offered = (request: ModelRequest | undefined): string[] =>
  (request?.tools ?? []).map((t) => t.name).filter((name) => name !== "tools.load");
const FILES = ["files.list", "files.read", "files.write"];

test("criterion 6: a query about files offers only the files toolset", async () => {
  const { gateway } = await chat([REPLY], [FILES_QUERY]);

  expect(offered(gateway.calls[0]?.request)).toEqual(FILES);
});

test("criterion 6: a query about the web offers files and web", async () => {
  const { gateway } = await chat([REPLY], [WEB_QUERY]);

  expect(offered(gateway.calls[0]?.request)).toEqual([...FILES, "browser"]);
});

test("criterion 6: an MCP server's tools are offered together or not at all", async () => {
  const options = { extraTools: weatherTools, policy: weatherPolicy() };

  const asked = await chat([REPLY], ["weather forecast: rain or storm alerts?"], options);
  const notAsked = await chat([REPLY], [FILES_QUERY], options);

  expect(offered(asked.gateway.calls[0]?.request)).toEqual([
    ...FILES,
    "mcp.weather.alerts",
    "mcp.weather.forecast",
  ]);
  expect(offered(notAsked.gateway.calls[0]?.request)).toEqual(FILES);
});

test("criterion 6: a toolset the previous Turn called stays offered", async () => {
  // Neither message matches the weather server; only the call made in the first Turn keeps it.
  const forecast: readonly FakeStep[] = [
    { type: "tool_call", callId: "c1", toolName: "mcp.weather.forecast", args: {} },
    USAGE,
  ];

  const { gateway } = await chat(
    [forecast, REPLY, REPLY],
    [FILES_QUERY, "thanks, and the second item?"],
    {
      extraTools: weatherTools,
      policy: weatherPolicy(),
    },
  );

  expect(offered(gateway.calls[0]?.request)).toEqual(FILES);
  expect(offered(gateway.calls[2]?.request)).toEqual([
    ...FILES,
    "mcp.weather.alerts",
    "mcp.weather.forecast",
  ]);
});

test("criterion 6: a Skill's Tool ceiling overrides matching; nothing outside the Grant is offered", async () => {
  const skillMd = `---\nname: weekly\ndescription: ${SKILL_DESCRIPTION}\ntool_ceiling: ["shell","files.read","not.granted"]\n---\n\n1. Read the notes.\n`;
  const files: Record<string, SkillFiles> = { [SHA]: { "SKILL.md": skillMd } };
  const gateway = FakeModelGateway.steps([REPLY]);
  const evalApp = await createEvalApp({
    db,
    userId: USER,
    gateway,
    skillFiles: { read: async (_u, _n, sha) => (sha ? (files[sha] ?? null) : null) },
  });
  await new SqliteMemoryRepository(db).setActiveVersion(TOOLSET_EVAL_VERSION);
  await evalApp.skillRepository.save({
    userId: USER,
    name: "weekly",
    status: "active",
    activeVersion: 1,
    createdAt: NOW,
    updatedAt: NOW,
  });
  await evalApp.skillRepository.addVersion({
    userId: USER,
    skillName: "weekly",
    version: 1,
    gitSha: SHA,
    toolCeiling: ["shell", "files.read", "not.granted"],
    evalScore: null,
    replay: null,
    createdAt: NOW,
  });
  const created = await evalApp.app.request("/sessions", { method: "POST" });
  const { sessionId } = (await created.json()) as { sessionId: string };

  const res = await evalApp.app.request(`/sessions/${sessionId}/messages`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ content: SKILL_DESCRIPTION }),
  });
  await res.text();

  expect(offered(gateway.calls[0]?.request)).toEqual(["shell", "files.read"]);
  expect(
    evalApp.exporter.spans.find((s) => s.name === "context.build")?.attributes["tools.selection"],
  ).toBe("skill");
});

test("criterion 6: with the embedder down every granted tool is offered and the span is marked fallback", async () => {
  const down: IEmbedder = { embed: async () => Promise.reject(new Error("embedder down")) };

  const { gateway, exporter } = await chat([REPLY], [FILES_QUERY], { embedder: down });

  // Every built-in the default Grant allows or asks for, as before toolsets.
  expect(offered(gateway.calls[0]?.request).toSorted()).toEqual([
    "browser",
    "cronjob",
    "delegate_task",
    "files.list",
    "files.read",
    "files.write",
    "shell",
    "skill_manage",
  ]);
  expect(exporter.spans.find((s) => s.name === "tools.select")?.attributes["tools.selection"]).toBe(
    "fallback",
  );
});

test("the budget report shows the tool tokens saved, and the meta event names the offered tools", async () => {
  const { exporter, raws } = await chat([REPLY], [FILES_QUERY]);

  const build = exporter.spans.find((s) => s.name === "context.build");
  expect(build?.attributes["context.tokens.tools_saved"]).toBeGreaterThan(0);
  expect(build?.attributes["tools.selection"]).toBe("matched");
  expect(raws[0]).toContain(`"tools":${JSON.stringify([...FILES, "tools.load"])}`);
});

test("the query is embedded once per Turn and shared by toolset selection and Recall", async () => {
  const queries: string[] = [];
  const inner = new FakeEmbedder();
  const counting: IEmbedder = {
    embed: (texts, version, role) => {
      if (role === "query") queries.push(...texts);
      return inner.embed(texts, version, role);
    },
  };

  await chat([REPLY], [FILES_QUERY], { embedder: counting });

  expect(queries).toEqual([FILES_QUERY]);
});
