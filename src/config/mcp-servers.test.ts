import { expect, test } from "bun:test";

import { mcpSecretScope, parseMcpServers, secretScopesWithMcp } from "./mcp-servers.ts";
import { DEFAULT_SECRET_SCOPES, SecretStore } from "./secret-store.ts";

test("parses servers and rejects bad ones naming the field, never a value", () => {
  expect(
    parseMcpServers({ servers: [{ name: "gh", url: "https://x/mcp", secret: "MCP_GH_TOKEN" }] }),
  ).toEqual([{ name: "gh", url: "https://x/mcp", secret: "MCP_GH_TOKEN" }]);
  expect(() => parseMcpServers({ servers: [{ name: "Bad.Name", url: "https://x" }] })).toThrow(
    /servers\.0\.name/,
  );
  expect(() => parseMcpServers({ servers: [{ name: "a", url: "not a url" }] })).toThrow(
    /servers\.0\.url/,
  );
  expect(() =>
    parseMcpServers({
      servers: [
        { name: "a", url: "https://x" },
        { name: "a", url: "https://y" },
      ],
    }),
  ).toThrow(/duplicate/);
});

test("each server's secret is readable only under its own scope", () => {
  const servers = parseMcpServers({
    servers: [
      { name: "a", url: "https://a/mcp", secret: "MCP_A_TOKEN" },
      { name: "b", url: "https://b/mcp", secret: "MCP_B_TOKEN" },
    ],
  });
  const store = new SecretStore(
    { MCP_A_TOKEN: "tok-a", MCP_B_TOKEN: "tok-b" },
    secretScopesWithMcp(servers, DEFAULT_SECRET_SCOPES),
  );

  expect(store.get("MCP_A_TOKEN", mcpSecretScope("a"))).toBe("tok-a");
  expect(() => store.get("MCP_A_TOKEN", mcpSecretScope("b"))).toThrow(/not allowed/);
  expect(() => store.get("MCP_B_TOKEN", "model")).toThrow(/not allowed/);
});

test("two servers cannot share one secret", () => {
  const servers = parseMcpServers({
    servers: [
      { name: "a", url: "https://a/mcp", secret: "SAME" },
      { name: "b", url: "https://b/mcp", secret: "SAME" },
    ],
  });

  expect(() => secretScopesWithMcp(servers, DEFAULT_SECRET_SCOPES)).toThrow(/shared/);
});
