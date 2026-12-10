import { expect, test } from "bun:test";

import { startFakeMcpServer } from "./fake-mcp-server.ts";
import { connectMcpClient } from "./mcp-client.ts";

test("lists a server's tools with their schemas", async () => {
  const { clientTransport } = await startFakeMcpServer();
  const client = await connectMcpClient(clientTransport);

  const tools = await client.listTools();

  expect(tools.map((t) => t.name).sort()).toEqual(["boom", "echo"]);
  expect(tools.find((t) => t.name === "echo")!.inputSchema).toMatchObject({ type: "object" });
  await client.close();
});

test("calls a tool and returns its text", async () => {
  const { clientTransport } = await startFakeMcpServer();
  const client = await connectMcpClient(clientTransport);

  expect(await client.callTool("echo", { text: "hi" })).toEqual({
    isError: false,
    text: "echo:hi",
  });
  await client.close();
});

test("a tool the server reports as failed comes back with isError", async () => {
  const { clientTransport } = await startFakeMcpServer();
  const client = await connectMcpClient(clientTransport);

  expect(await client.callTool("boom", {})).toEqual({ isError: true, text: "it broke" });
  await client.close();
});
