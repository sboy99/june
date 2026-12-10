import { afterEach, beforeEach, expect, test } from "bun:test";

import { defaultUserPolicy, loadToolsetConfig } from "@june/config";
import { fakeClock } from "@june/core";
import type { EmbeddingVersion, ModelRequest, Policy, ToolRule } from "@june/core";
import { FakeModelGateway, type FakeStep } from "@june/gateway";
import { JuneDb, SqliteMemoryRepository } from "@june/store";

import { createEvalApp, type EvalAppOptions } from "../support/eval-app.ts";
import { createRunWorker, FIRE_MS, RUN_BUDGETS, RUN_USAGE, seedSchedule } from "../support/runs.ts";

const USER = "tools-load-user";
const USAGE = { type: "usage", model: "fake", usage: { inputTokens: 2, outputTokens: 2 } } as const;
const REPLY: readonly FakeStep[] = [{ type: "delta", text: "ok" }, USAGE];
const BUDGETS = {
  maxSteps: 12,
  maxTokens: 60_000,
  maxCostUsd: 0.5,
  maxWallMs: 120_000,
  approvalTimeoutMs: 300_000,
};
const FILES_QUERY = "read my notes files";
const FILES = ["files.list", "files.read", "files.write"];
/** A wide vector keeps unrelated words of `FakeEmbedder` apart, as a real embedder does. */
const VERSION: EmbeddingVersion = { model: "fake-embed", dim: 512 };

let db: JuneDb;
beforeEach(() => {
  db = JuneDb.open(":memory:");
});
afterEach(() => db.close());

const load = (callId: string, toolset: string): readonly FakeStep[] => [
  { type: "tool_call", callId, toolName: "tools.load", args: { toolset } },
  USAGE,
];
const offered = (request: ModelRequest | undefined): string[] =>
  (request?.tools ?? []).map((t) => t.name);
const loadSpec = (request: ModelRequest | undefined) =>
  request?.tools?.find((t) => t.name === "tools.load");

/** One Turn of a new Session; returns the model requests, the trace and the raw SSE. */
async function turn(
  steps: readonly (readonly FakeStep[])[],
  options: Partial<Pick<EvalAppOptions, "policy">> = {},
) {
  const gateway = FakeModelGateway.steps(steps);
  const evalApp = await createEvalApp({ db, userId: USER, gateway, ...options });
  await new SqliteMemoryRepository(db).setActiveVersion(VERSION);
  const created = await evalApp.app.request("/sessions", { method: "POST" });
  const { sessionId } = (await created.json()) as { sessionId: string };
  const res = await evalApp.app.request(`/sessions/${sessionId}/messages`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ content: FILES_QUERY }),
  });
  return { ...evalApp, gateway, raw: await res.text() };
}

test("criterion 7: tools.load of a held-back toolset offers it from the next Step", async () => {
  const { gateway } = await turn([load("l1", "exec"), REPLY]);

  const first = gateway.calls[0]?.request;
  expect(offered(first)).toEqual([...FILES, "tools.load"]);
  expect(loadSpec(first)?.description).toContain("- exec: Shell commands and terminal:");
  // Sorted by toolset then name, so `exec` comes before `files`; `tools.load` stays last.
  expect(offered(gateway.calls[1]?.request)).toEqual(["shell", ...FILES, "tools.load"]);
  expect(loadSpec(gateway.calls[1]?.request)?.description).not.toContain("- exec:");
});

test("criterion 7: a fourth load is refused and tools.load is no longer offered after the third", async () => {
  const { gateway, raw } = await turn([
    load("l1", "exec"),
    load("l2", "web"),
    load("l3", "background"),
    load("l4", "skills"),
    REPLY,
  ]);

  expect(offered(gateway.calls[3]?.request)).not.toContain("tools.load");
  expect(offered(gateway.calls[3]?.request)).toEqual(
    expect.arrayContaining(["shell", "browser", "cronjob"]),
  );
  const fourth = gateway.calls[4]?.request.messages.find(
    (m) => m.role === "tool" && m.callId === "l4",
  );
  expect(fourth?.content).toContain("limit of 3 loads");
  expect(raw).toContain('"callId":"l4","ok":false');
});

test("criterion 7: a toolset outside the Grant is never offered, listed or loadable", async () => {
  const base = defaultUserPolicy(BUDGETS);
  const policy: Policy = { ...base, grant: [{ tool: "browser", verdict: "deny" }, ...base.grant] };

  const { gateway } = await turn([load("l1", "web"), REPLY], { policy });

  for (const call of gateway.calls) {
    expect(offered(call.request)).not.toContain("browser");
    expect(loadSpec(call.request)?.description ?? "").not.toContain("- web:");
  }
  const refused = gateway.calls[1]?.request.messages.find(
    (m) => m.role === "tool" && m.callId === "l1",
  );
  expect(refused?.content).toContain("not a loadable toolset");
});

test("tools.load is not offered while nothing granted is held back", async () => {
  const embedderDown = { embed: async () => Promise.reject(new Error("down")) };
  const gateway = FakeModelGateway.steps([REPLY]);
  const evalApp = await createEvalApp({
    db,
    userId: USER,
    gateway,
    memory: { embedder: embedderDown },
  });
  await new SqliteMemoryRepository(db).setActiveVersion(VERSION);
  const created = await evalApp.app.request("/sessions", { method: "POST" });
  const { sessionId } = (await created.json()) as { sessionId: string };

  const res = await evalApp.app.request(`/sessions/${sessionId}/messages`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ content: FILES_QUERY }),
  });
  await res.text();

  expect(offered(gateway.calls[0]?.request)).not.toContain("tools.load");
});

test("loads are visible in the trace and stored as tool calls", async () => {
  const { exporter, gateway } = await turn([load("l1", "exec"), load("l2", "nope"), REPLY]);

  const loads = exporter.spans.filter((s) => s.name === "tools.load").map((s) => s.attributes);
  expect(loads).toEqual([
    expect.objectContaining({
      "tools.load.outcome": "loaded",
      "tools.load.toolset": "exec",
      "tools.loads": 1,
    }),
    expect.objectContaining({ "tools.load.outcome": "refused", "tools.loads": 1 }),
  ]);
  expect(loads[1]?.["tools.load.toolset"]).toBeUndefined();
  expect(exporter.spans.find((s) => s.name === "loop")?.attributes["tools.loads"]).toBe(1);
  // Gate 2 judges both loads (an audit row each); the second ran and was refused by the load itself.
  expect(db.rows("tool_calls").map((r) => [r.tool, r.verdict, r.ok])).toEqual([
    ["tools.load", "allow", 1],
    ["tools.load", "allow", 0],
  ]);
  expect(db.rows("audit_log").filter((r) => r.action === "tool.allowed")).toHaveLength(2);
  expect(exporter.spans.filter((s) => s.name === "gate2")).toHaveLength(2);
  expect(gateway.calls).toHaveLength(3);
});

test("a Policy that denies tools.load: it is not offered, and Gate 2 denies a call with an audit row", async () => {
  const base = defaultUserPolicy(BUDGETS);
  const policy: Policy = {
    ...base,
    grant: [{ tool: "tools.load", verdict: "deny" }, ...base.grant],
  };

  const { gateway } = await turn([load("l1", "exec"), REPLY], { policy });

  expect(offered(gateway.calls[0]?.request)).toEqual(FILES);
  expect(offered(gateway.calls[1]?.request)).toEqual(FILES);
  expect(db.rows("tool_calls").map((r) => [r.tool, r.verdict, r.ok])).toEqual([
    ["tools.load", "deny", null],
  ]);
  expect(db.rows("audit_log").filter((r) => r.action === "tool.denied")).toHaveLength(1);
  const denied = gateway.calls[1]?.request.messages.find(
    (m) => m.role === "tool" && m.callId === "l1",
  );
  expect(denied?.content).toContain("Denied by policy");
});

test("an unattended Run can load a held-back toolset, and Gate 2 still turns `ask` into `deny`", async () => {
  const rules: readonly ToolRule[] = [
    { tool: "files.read", verdict: "allow" },
    { tool: "shell", verdict: "ask" },
  ];
  const clock = fakeClock(FIRE_MS + 1_000);
  await seedSchedule(db, USER, { prompt: FILES_QUERY });
  await new SqliteMemoryRepository(db).setActiveVersion(VERSION);
  const shell: FakeStep = {
    type: "tool_call",
    callId: "s1",
    toolName: "shell",
    args: { command: "ls" },
  };
  const gateway = FakeModelGateway.steps([
    [...load("l1", "exec")],
    [shell, RUN_USAGE],
    [{ type: "delta", text: "done" }, RUN_USAGE],
  ]);
  const schedulerPolicy: Policy = { principal: "scheduler", grant: rules, budgets: RUN_BUDGETS };
  const env = await createRunWorker({
    db,
    gateway,
    clock,
    userId: USER,
    schedulerPolicy,
    toolsets: loadToolsetConfig({}),
  });

  await env.scheduler.tick(clock.ms);
  await env.worker.runner.drain();

  expect(offered(gateway.calls[0]?.request)).toEqual(["files.read", "tools.load"]);
  // Sorted by toolset then name: `exec` before `files`; nothing is held back any more, so no `tools.load`.
  expect(offered(gateway.calls[1]?.request)).toEqual(["shell", "files.read"]);
  expect(db.rows("tool_calls").map((r) => [r.tool, r.verdict])).toEqual([
    ["tools.load", "allow"],
    ["shell", "deny"],
  ]);
});
