import { expect, test } from "bun:test";

import type { IMcpClient, McpServerConfig, McpToolDefinition } from "@june/core";

import { loadMcpTools, mcpToolName } from "./mcp-tool.ts";

const SERVER: McpServerConfig = { name: "files", url: "https://mcp.example/mcp" };
const ECHO: McpToolDefinition = {
  name: "echo",
  description: "Echo text",
  inputSchema: { type: "object", properties: { text: { type: "string" } } },
};

function fakeClient(call?: IMcpClient["callTool"]): IMcpClient {
  return {
    listTools: async () => [ECHO],
    callTool:
      call ?? (async (_name, args) => ({ isError: false, text: `echo:${String(args.text)}` })),
    close: async () => {},
  };
}

const loadOne = (client: IMcpClient) =>
  loadMcpTools([{ server: SERVER, connect: async () => client }], 100, () => {});

test("names tools mcp.<server>.<tool> and keeps the server's schema, marking the description as foreign", async () => {
  const [tool] = await loadOne(fakeClient());

  expect(tool!.name).toBe("mcp.files.echo");
  expect(mcpToolName("files", "echo")).toBe("mcp.files.echo");
  expect(tool!.risk).toBe("high");
  expect(tool!.parameters).toEqual(ECHO.inputSchema);
  expect(tool!.description).toContain("files");
  expect(tool!.description).toContain("Echo text");
});

test("a call goes to the server with the tool's own name and returns its text", async () => {
  const calls: unknown[] = [];
  const [tool] = await loadOne(
    fakeClient(async (name, args) => {
      calls.push([name, args]);
      return { isError: false, text: "hi" };
    }),
  );

  const result = await tool!.execute({ text: "hi" });

  expect(result).toEqual({ ok: true, output: "hi" });
  expect(calls).toEqual([["echo", { text: "hi" }]]);
});

test("a server-reported error is a failed result the model sees", async () => {
  const [tool] = await loadOne(fakeClient(async () => ({ isError: true, text: "no such thing" })));

  expect(await tool!.execute({})).toEqual({ ok: false, output: "no such thing" });
});

test("a transport failure is a failed result, not a throw, so the registry never replays the call", async () => {
  const [tool] = await loadOne(
    fakeClient(async () => {
      throw new Error("socket closed");
    }),
  );

  const result = await tool!.execute({});

  expect(result.ok).toBe(false);
  expect(result.output).toContain("socket closed");
});

test("long output is cut at the cap", async () => {
  const [tool] = await loadOne(fakeClient(async () => ({ isError: false, text: "x".repeat(500) })));

  const result = await tool!.execute({});

  expect(result.output).toContain("[output truncated: 400 more characters not shown]");
});

test("a server that cannot connect is skipped with a warning that names the server only", async () => {
  const warnings: string[] = [];
  const bad: McpServerConfig = { name: "down", url: "https://x", secret: "TOKEN" };
  const tools = await loadMcpTools(
    [
      {
        server: bad,
        connect: async () => {
          throw new Error("401 Bearer sk-secret-token");
        },
      },
      { server: SERVER, connect: async () => fakeClient() },
    ],
    100,
    (message) => warnings.push(message),
  );

  expect(tools.map((t) => t.name)).toEqual(["mcp.files.echo"]);
  expect(warnings).toHaveLength(1);
  expect(warnings[0]).toContain("down");
  expect(warnings[0]).not.toContain("sk-secret-token");
});
