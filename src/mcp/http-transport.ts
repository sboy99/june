import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";

/** Factory: Streamable HTTP transport to a remote MCP server, with an optional bearer token on every request. */
export function createHttpTransport(url: string, bearerToken?: string): Transport {
  return new StreamableHTTPClientTransport(new URL(url), {
    ...(bearerToken
      ? { requestInit: { headers: { Authorization: `Bearer ${bearerToken}` } } }
      : {}),
  });
}
