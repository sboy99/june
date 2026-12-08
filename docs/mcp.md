# MCP client tools

Tools of remote MCP servers join the same registry as the built-ins. Configured servers are connected at API startup; each of their tools becomes `mcp.<server>.<tool>`, a `high` risk `ITool`.

## Configure a server

Set `JUNE_MCP_SERVERS_FILE` to a JSON file. Unset means no MCP tools.

```json
{
  "servers": [
    { "name": "docs", "url": "https://mcp.example.com/mcp", "secret": "MCP_DOCS_TOKEN" }
  ]
}
```

- `name`: lowercase letters, digits, `_`, `-`. Unique. It names the tools and the secret scope.
- `url`: a Streamable HTTP MCP endpoint.
- `secret` (optional): the env var holding the bearer token. Put the value in `.env` (`MCP_DOCS_TOKEN=...`), never in the file.

The token is read through `SecretStore` under the server's own scope, `mcp:<name>`. Another server, or the model gateway, cannot read it, and two servers cannot share one secret name. The token goes only into that server's transport header; it is not in tool args, results, rows, spans or SSE.

A server that fails to connect is skipped at startup with a warning naming only the server.

Only remote servers are supported. A server that must run code on this machine would have to run inside the Sandbox, which today executes one command at a time and cannot hold a stdio process open; that is left for later.

## Write Policy rules

An MCP tool with no rule is denied by default and is not offered to the model. Rules are checked in, in `DEFAULT_USER_RULES` in `src/config/policy.ts` (env can never set rules). Order matters: deny rules with an `argsPattern` run first, then the first matching rule wins.

```ts
{ tool: "mcp.docs.search", verdict: "allow" },
{ tool: "mcp.docs.delete_page", argsPattern: "\"path\":\"/prod/", verdict: "deny" },
{ tool: "mcp.docs.update_page", verdict: "ask" },
```

- `allow`: runs at once. Offered to the model.
- `ask`: opens an Approval; runs only when the user approves. Offered to the model.
- `deny`, or no rule: never offered, never runs; the call is audited as `tool.denied`.
- `argsPattern` is a regular expression over the canonical JSON of the args.

Prefer `ask` for anything that writes or sends data. A server's tool list and descriptions are untrusted: the description is cut and prefixed with the server name, and only your rules decide what the model may use.

## What stays the same

MCP calls go through Gate 2 and the Approval flow, are redacted and stored in `tool_calls` like built-in calls, and their results come back wrapped as `<tool_result tool="mcp.docs.search" untrusted="true">`. A server-reported error or a transport failure is a failed result; MCP calls are not retried, because a replay could repeat a side effect.

## Tests

Hard tests use an in-process fake server (`startFakeMcpServer` in `src/mcp`, SDK in-memory transport). No network is needed: `evals/tasks/mcp.test.ts`.
