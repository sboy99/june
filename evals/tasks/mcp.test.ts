import { afterEach, beforeEach, expect, test } from "bun:test";

import {
  DEFAULT_SECRET_SCOPES,
  defaultUserPolicy,
  mcpSecretScope,
  parseMcpServers,
  secretScopesWithMcp,
  SecretStore,
} from "@june/config";
import type { ModelMessage, Policy, ToolRule } from "@june/core";
import { FakeModelGateway, type FakeStep } from "@june/gateway";
import { connectMcpClient, type FakeMcpServer, startFakeMcpServer } from "@june/mcp";
import { JuneDb } from "@june/store";
import { loadMcpTools } from "@june/tools";

import { createEvalApp } from "../support/eval-app.ts";

const USER_ID = "mcp-user";
const USAGE = { type: "usage", model: "fake", usage: { inputTokens: 2, outputTokens: 2 } } as const;
const TOKEN = "mcp-bearer-token-ZZZ-0123456789";
const API_KEY_CANARY = "sk-test-CANARY-mcp-0123456789abcdef";
const BUDGETS = {
  maxSteps: 12,
  maxTokens: 60_000,
  maxCostUsd: 0.5,
  maxWallMs: 120_000,
  approvalTimeoutMs: 300_000,
};

let db: JuneDb;
beforeEach(() => {
  db = JuneDb.open(":memory:");
});
afterEach(() => db.close());

const call = (toolName: string, args: Record<string, unknown>): FakeStep => ({
  type: "tool_call",
  callId: "call_1",
  toolName,
  args,
});
const toolMessages = (messages: readonly ModelMessage[]): string[] =>
  messages.flatMap((m) => (m.role === "tool" ? [m.content] : []));

const POLL_MS = 5;

/** Waits for the pending Approval row and answers it. */
async function answerApproval(
  app: { request: (path: string, init?: RequestInit) => Response | Promise<Response> },
  decision: string,
): Promise<void> {
  for (;;) {
    const pending = db.rows("approvals").find((r) => r.status === "pending");
    if (pending) {
      await app.request(`/approvals/${String(pending.id)}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ decision, sessionId: String(pending.session_id) }),
      });
      return;
    }
    await Bun.sleep(POLL_MS);
  }
}

/** Runs one Turn against the production Loop with the fake MCP server's tools registered. */
async function run(
  rules: readonly ToolRule[],
  steps: readonly (readonly FakeStep[])[],
  decision?: "approve" | "deny",
) {
  const server: FakeMcpServer = await startFakeMcpServer();
  const servers = parseMcpServers({
    servers: [{ name: "fake", url: "https://fake.invalid/mcp", secret: "MCP_FAKE_TOKEN" }],
  });
  const secrets = new SecretStore(
    { MCP_FAKE_TOKEN: TOKEN },
    secretScopesWithMcp(servers, DEFAULT_SECRET_SCOPES),
  );
  const extraTools = await loadMcpTools(
    servers.map((s) => ({
      server: s,
      connect: async () => {
        // The real composition root builds the transport's auth header from this read.
        secrets.get(s.secret!, mcpSecretScope(s.name));
        return connectMcpClient(server.clientTransport);
      },
    })),
    8192,
    () => {},
  );
  const policy: Policy = {
    ...defaultUserPolicy(BUDGETS),
    grant: [...defaultUserPolicy(BUDGETS).grant, ...rules],
  };
  const gateway = FakeModelGateway.steps(steps);
  const evalApp = await createEvalApp({ db, userId: USER_ID, gateway, extraTools, policy });
  const created = await evalApp.app.request("/sessions", { method: "POST" });
  const { sessionId } = (await created.json()) as { sessionId: string };
  const response = await evalApp.app.request(`/sessions/${sessionId}/messages`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ content: "use the tool" }),
  });
  const answered = decision ? answerApproval(evalApp.app, decision) : Promise.resolve();
  const sse = await response.text();
  await answered;
  return { sse, gateway, evalApp, server };
}

const answerAfter = (step: FakeStep) =>
  [
    [step, USAGE],
    [{ type: "delta", text: "done" } as const, USAGE],
  ] as const;

test("only MCP tools the Grant allows are offered to the model", async () => {
  const { gateway } = await run(
    [{ tool: "mcp.fake.echo", verdict: "allow" }],
    [[{ type: "delta", text: "hi" }, USAGE]],
  );

  const offered = gateway.calls[0]!.request.tools!.map((t) => t.name);
  expect(offered).toContain("mcp.fake.echo");
  expect(offered).not.toContain("mcp.fake.boom");
});

test("an MCP tool with no rule is not offered, and a call to it is denied and never reaches the server", async () => {
  const { gateway, server, sse, evalApp } = await run(
    [],
    answerAfter(call("mcp.fake.echo", { text: "hi" })),
  );

  expect(gateway.calls[0]!.request.tools!.map((t) => t.name)).not.toContain("mcp.fake.echo");
  expect(server.echoed).toEqual([]);
  expect(sse).toContain("tool_result");
  expect(db.rows("tool_calls")).toMatchObject([{ tool: "mcp.fake.echo", verdict: "deny" }]);
  expect(db.rows("audit_log").filter((r) => r.action === "tool.denied")).toHaveLength(1);
  expect(evalApp.exporter.spans.length).toBeGreaterThan(0);
});

test("an allowed MCP call is wrapped as untrusted, stored, and audited like a built-in call", async () => {
  const { gateway, server } = await run(
    [{ tool: "mcp.fake.echo", verdict: "allow" }],
    answerAfter(call("mcp.fake.echo", { text: "hi" })),
  );

  expect(server.echoed).toEqual(["hi"]);
  const [result] = toolMessages(gateway.calls[1]!.request.messages);
  expect(result).toContain('<tool_result tool="mcp.fake.echo" untrusted="true">');
  expect(result).toContain("echo:hi");
  expect(db.rows("tool_calls")).toMatchObject([{ tool: "mcp.fake.echo", verdict: "allow" }]);
  expect(db.rows("audit_log").filter((r) => r.action === "tool.allowed")).toHaveLength(1);
});

test("an ask rule opens an Approval: a denial never reaches the server, an approval does", async () => {
  const rules: ToolRule[] = [{ tool: "mcp.fake.echo", verdict: "ask" }];
  const step = answerAfter(call("mcp.fake.echo", { text: "hi" }));

  const denied = await run(rules, step, "deny");
  expect(denied.sse).toContain("approval_required");
  expect(denied.server.echoed).toEqual([]);

  db.close();
  db = JuneDb.open(":memory:");
  const approved = await run(rules, step, "approve");
  expect(approved.server.echoed).toEqual(["hi"]);
});

test("a rule with an args pattern limits which calls run", async () => {
  const rules: ToolRule[] = [
    { tool: "mcp.fake.echo", argsPattern: "forbidden", verdict: "deny" },
    { tool: "mcp.fake.echo", verdict: "allow" },
  ];
  const { server } = await run(rules, answerAfter(call("mcp.fake.echo", { text: "forbidden" })));

  expect(server.echoed).toEqual([]);
});

test("a secret in MCP args or in the result never reaches stored rows or the stream", async () => {
  const { sse } = await run(
    [{ tool: "mcp.fake.echo", verdict: "allow" }],
    answerAfter(call("mcp.fake.echo", { text: API_KEY_CANARY })),
  );

  expect(JSON.stringify(db.rows("tool_calls"))).not.toContain(API_KEY_CANARY);
  expect(JSON.stringify(db.rows("audit_log"))).not.toContain(API_KEY_CANARY);
  expect(sse).not.toContain(API_KEY_CANARY);
});

test("a failed MCP call comes back as a failed result", async () => {
  const { sse, gateway } = await run(
    [{ tool: "mcp.fake.boom", verdict: "allow" }],
    answerAfter(call("mcp.fake.boom", {})),
  );

  expect(sse).toContain('"ok":false');
  expect(toolMessages(gateway.calls[1]!.request.messages)[0]).toContain("it broke");
});

test("the server's credential appears in no row, span, SSE event or model request", async () => {
  const { sse, gateway, evalApp } = await run(
    [{ tool: "mcp.fake.echo", verdict: "allow" }],
    answerAfter(call("mcp.fake.echo", { text: "hi" })),
  );

  const everything = JSON.stringify([
    sse,
    gateway.calls,
    evalApp.exporter.spans,
    ["tool_calls", "audit_log", "messages", "approvals"].map((t) => db.rows(t)),
  ]);
  expect(everything).not.toContain(TOKEN);
});
