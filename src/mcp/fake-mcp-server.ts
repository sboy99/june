import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";
import { z } from "zod";

export interface FakeMcpServer {
  readonly clientTransport: Transport;
  /** Arguments of every `echo` call the server received, in order. */
  readonly echoed: readonly string[];
}

/** In-process MCP server for tests and evals: tools `echo` and `boom` (always fails). No network. */
export async function startFakeMcpServer(): Promise<FakeMcpServer> {
  const echoed: string[] = [];
  const server = new McpServer({ name: "fake", version: "1.0.0" });
  server.registerTool(
    "echo",
    { description: "Echo text back", inputSchema: { text: z.string() } },
    async ({ text }) => {
      echoed.push(text);
      return { content: [{ type: "text", text: `echo:${text}` }] };
    },
  );
  server.registerTool("boom", { description: "Always fails" }, async () => ({
    isError: true,
    content: [{ type: "text", text: "it broke" }],
  }));
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  return { clientTransport, echoed };
}
