/** One configured MCP server. Remote only: the Sandbox cannot hold a stdio server open. */
export interface McpServerConfig {
  /** Lowercase letters, digits, `_` and `-`. Names the server's tools (`mcp.<name>.<tool>`) and its secret scope. */
  readonly name: string;
  readonly url: string;
  /** Name of the env secret holding the bearer token, read through the SecretStore under this server's own scope. */
  readonly secret?: string;
}

export interface McpToolDefinition {
  readonly name: string;
  readonly description?: string;
  readonly inputSchema: Readonly<Record<string, unknown>>;
}

export interface McpCallResult {
  readonly isError: boolean;
  /** Text of the result. Untrusted data. */
  readonly text: string;
}

/** A connected MCP server. */
export interface IMcpClient {
  listTools(): Promise<readonly McpToolDefinition[]>;
  callTool(name: string, args: Readonly<Record<string, unknown>>): Promise<McpCallResult>;
  close(): Promise<void>;
}
