import type { IMcpClient, McpCallResult, McpToolDefinition } from "@june/core";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";

const CLIENT_INFO = { name: "june", version: "0.1.0" } as const;
const NON_TEXT_PLACEHOLDER = "[non-text content omitted]";

/** Factory: connects the official SDK client over `transport` and exposes it as `IMcpClient`. */
export async function connectMcpClient(transport: Transport): Promise<IMcpClient> {
  const client = new Client(CLIENT_INFO);
  await client.connect(transport);
  return {
    async listTools(): Promise<readonly McpToolDefinition[]> {
      const definitions: McpToolDefinition[] = [];
      let cursor: string | undefined;
      do {
        const page = await client.listTools(cursor ? { cursor } : undefined);
        for (const tool of page.tools) {
          definitions.push({
            name: tool.name,
            ...(tool.description ? { description: tool.description } : {}),
            inputSchema: tool.inputSchema,
          });
        }
        cursor = page.nextCursor;
      } while (cursor);
      return definitions;
    },
    async callTool(name, args): Promise<McpCallResult> {
      const result = await client.callTool({ name, arguments: { ...args } });
      const parts = Array.isArray(result.content)
        ? (result.content as { type: string; text?: string }[])
        : [];
      const text = parts
        .map((part) => (part.type === "text" ? (part.text ?? "") : NON_TEXT_PLACEHOLDER))
        .join("\n");
      return { isError: result.isError === true, text };
    },
    close: () => client.close(),
  };
}
