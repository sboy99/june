import type { McpServerConfig } from "@june/core";
import { z } from "zod";

import type { SecretScopeTable } from "./secret-store.ts";

const serverSchema = z.object({
  name: z.string().regex(/^[a-z0-9_-]+$/, { message: "must be lowercase letters, digits, _ or -" }),
  url: z.url(),
  secret: z.string().min(1).optional(),
});
const fileSchema = z.object({ servers: z.array(serverSchema) });

/** Scope a server's secret is held under. One server, one scope. */
export const mcpSecretScope = (serverName: string): string => `mcp:${serverName}`;

/** Validates the MCP servers file. Failures name the field and never echo a value. */
export function parseMcpServers(raw: unknown): readonly McpServerConfig[] {
  const result = fileSchema.safeParse(raw);
  if (!result.success) {
    const detail = result.error.issues
      .map((i) => `${i.path.join(".") || "file"}: ${i.message}`)
      .join("; ");
    throw new Error(`Invalid MCP servers file: ${detail}`);
  }
  const names = result.data.servers.map((s) => s.name);
  const duplicate = names.find((name, index) => names.indexOf(name) !== index);
  if (duplicate !== undefined)
    throw new Error(`Invalid MCP servers file: duplicate server name ${duplicate}`);
  return result.data.servers.map(({ name, url, secret }) => ({
    name,
    url,
    ...(secret ? { secret } : {}),
  }));
}

/** Reads and validates the MCP servers file (JSON). */
export async function loadMcpServersFile(path: string): Promise<readonly McpServerConfig[]> {
  let raw: unknown;
  try {
    raw = JSON.parse(await Bun.file(path).text());
  } catch {
    throw new Error(`Invalid MCP servers file ${path}: cannot be read or is not valid JSON`);
  }
  return parseMcpServers(raw);
}

/** The scope table plus one entry per server secret, scoped to that server alone. */
export function secretScopesWithMcp(
  servers: readonly McpServerConfig[],
  base: SecretScopeTable,
): SecretScopeTable {
  const added: Record<string, readonly string[]> = {};
  for (const { name, secret } of servers) {
    if (secret === undefined) continue;
    if (secret in base || secret in added)
      throw new Error(`Invalid MCP servers file: secret for ${name} is shared or reserved`);
    added[secret] = [mcpSecretScope(name)];
  }
  return { ...base, ...added };
}
