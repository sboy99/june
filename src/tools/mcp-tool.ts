import { safeErrorText } from "@june/core";
import type {
  IMcpClient,
  ITool,
  JsonSchema,
  McpServerConfig,
  McpToolDefinition,
  ToolArgs,
  ToolResult,
  ToolRisk,
} from "@june/core";

import { capOutput } from "./output-cap.ts";

const MAX_DESCRIPTION_CHARS = 500;

export const mcpToolName = (server: string, tool: string): string => `mcp.${server}.${tool}`;

/**
 * One tool of a connected MCP server, in the same registry as the built-ins. Always `high` risk.
 * Name, description and schema come from a foreign server, so the description is cut and says where it came from.
 * A server error or a transport failure is a failed result: a call is never replayed by the registry.
 */
export class McpTool implements ITool {
  readonly name: string;
  readonly description: string;
  readonly risk: ToolRisk = "high";
  readonly parameters: JsonSchema;
  /** Every tool of one server is one toolset, named after the server: offered together or not at all. */
  readonly toolset: string;

  constructor(
    server: string,
    private readonly definition: McpToolDefinition,
    private readonly client: IMcpClient,
    private readonly outputMaxChars: number,
  ) {
    this.name = mcpToolName(server, definition.name);
    this.toolset = server;
    this.description = `[MCP server ${server}] ${definition.description ?? definition.name}`.slice(
      0,
      MAX_DESCRIPTION_CHARS,
    );
    this.parameters = definition.inputSchema;
  }

  public async execute(args: ToolArgs): Promise<ToolResult> {
    try {
      const result = await this.client.callTool(this.definition.name, args);
      return { ok: !result.isError, output: capOutput(result.text, this.outputMaxChars) };
    } catch (error) {
      return { ok: false, output: `MCP call failed: ${safeErrorText(error)}` };
    }
  }
}

export interface McpServerConnection {
  readonly server: McpServerConfig;
  /** Opens the connection. Credentials are read by the caller; this module never sees them. */
  readonly connect: () => Promise<IMcpClient>;
}

/** Connects every server and lists its tools. A server that fails is skipped with a warning naming only the server. */
export async function loadMcpTools(
  servers: readonly McpServerConnection[],
  outputMaxChars: number,
  warn: (message: string) => void,
): Promise<readonly McpTool[]> {
  const perServer = await Promise.all(
    servers.map(async ({ server, connect }) => {
      try {
        const client = await connect();
        const definitions = await client.listTools();
        return definitions.map(
          (definition) => new McpTool(server.name, definition, client, outputMaxChars),
        );
      } catch {
        warn(`MCP server ${server.name} is unavailable and its tools were skipped`);
        return [];
      }
    }),
  );
  return perServer.flat();
}
