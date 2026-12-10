import { afterEach, beforeEach, expect, test } from "bun:test";

import { defaultUserPolicy, loadToolsetConfig } from "@june/config";
import { fakeClock } from "@june/core";
import type { EmbeddingVersion, ModelRequest, Policy, ToolRule } from "@june/core";
import { FakeModelGateway, type FakeStep } from "@june/gateway";
import { JuneDb, SqliteMemoryRepository } from "@june/store";

import { createEvalApp } from "../support/eval-app.ts";
import { createRunWorker, FIRE_MS, RUN_BUDGETS, RUN_USAGE, seedSchedule } from "../support/runs.ts";

const USER = "toolsets-unattended";
/** A wide vector keeps unrelated words of `FakeEmbedder` apart, as a real embedder does. */
const VERSION: EmbeddingVersion = { model: "fake-embed", dim: 512 };
const WEB_TASK = "search the internet for the latest news";
const FILES = ["files.list", "files.read"];

/** An Unattended Policy wider than the default, so selection has something to hold back; `ask` still becomes `deny`. */
const UNATTENDED_RULES: readonly ToolRule[] = [
  { tool: "files.read", verdict: "allow" },
  { tool: "files.list", verdict: "allow" },
  { tool: "shell", verdict: "ask" },
  { tool: "browser", verdict: "ask" },
];
const unattended = (principal: "scheduler" | "subagent"): Policy => ({
  principal,
  grant: UNATTENDED_RULES,
  budgets: RUN_BUDGETS,
});

let db: JuneDb;
beforeEach(() => {
  db = JuneDb.open(":memory:");
});
afterEach(() => db.close());

/** The selected tools; `tools.load`, offered while a toolset is held back, is covered by evals/tasks/tools-load.test.ts. */
const offered = (request: ModelRequest | undefined): string[] =>
  (request?.tools ?? []).map((t) => t.name).filter((name) => name !== "tools.load");
const browse = (callId: string): FakeStep => ({
  type: "tool_call",
  callId,
  toolName: "browser",
  args: { url: "https://example.com" },
});
const say = (text: string): readonly FakeStep[] => [{ type: "delta", text }, RUN_USAGE];

test("criterion 8: a scheduled Run is offered the toolsets its prompt matches, and `ask` still becomes `deny`", async () => {
  const clock = fakeClock(FIRE_MS + 1_000);
  await seedSchedule(db, USER, { prompt: WEB_TASK });
  await new SqliteMemoryRepository(db).setActiveVersion(VERSION);
  const gateway = FakeModelGateway.steps([[browse("c1"), RUN_USAGE], say("done")]);
  const env = await createRunWorker({
    db,
    gateway,
    clock,
    userId: USER,
    schedulerPolicy: unattended("scheduler"),
    toolsets: loadToolsetConfig({}),
  });

  await env.scheduler.tick(clock.ms);
  await env.worker.runner.drain();

  expect(offered(gateway.calls[0]?.request)).toEqual([...FILES, "browser"]);
  expect(db.rows("tool_calls").map((r) => [r.tool, r.verdict])).toEqual([["browser", "deny"]]);
});

test("criterion 8: a scheduled Run about files is offered only files", async () => {
  const clock = fakeClock(FIRE_MS + 1_000);
  await seedSchedule(db, USER, { prompt: "read my notes files" });
  await new SqliteMemoryRepository(db).setActiveVersion(VERSION);
  const gateway = FakeModelGateway.steps([say("done")]);
  const env = await createRunWorker({
    db,
    gateway,
    clock,
    userId: USER,
    schedulerPolicy: unattended("scheduler"),
    toolsets: loadToolsetConfig({}),
  });

  await env.scheduler.tick(clock.ms);
  await env.worker.runner.drain();

  expect(offered(gateway.calls[0]?.request)).toEqual(FILES);
});

test("criterion 8: a sub-agent is offered the toolsets its task matches, and `ask` still becomes `deny`", async () => {
  const delegate: FakeStep = {
    type: "tool_call",
    callId: "p1",
    toolName: "delegate_task",
    args: { task: WEB_TASK },
  };
  const gateway = FakeModelGateway.steps([
    [delegate, RUN_USAGE],
    [browse("c1"), RUN_USAGE],
    say("child done"),
    say("done"),
  ]);
  const evalApp = await createEvalApp({
    db,
    userId: USER,
    gateway,
    policy: defaultUserPolicy(RUN_BUDGETS),
    subagentPolicy: unattended("subagent"),
  });
  await new SqliteMemoryRepository(db).setActiveVersion(VERSION);
  const created = await evalApp.app.request("/sessions", { method: "POST" });
  const { sessionId } = (await created.json()) as { sessionId: string };

  const res = await evalApp.app.request(`/sessions/${sessionId}/messages`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ content: "ask a helper to look this up on the web" }),
  });
  await res.text();

  const child = gateway.calls[1]?.request;
  expect(child?.envelope.principal).toBe("subagent");
  expect(offered(child)).toEqual([...FILES, "browser"]);
  const childRow = db.rows("tool_calls").find((r) => r.parent_tool_call_id !== null);
  expect([childRow?.tool, childRow?.verdict]).toEqual(["browser", "deny"]);
  const selections = evalApp.exporter.spans
    .filter((s) => s.name === "tools.select")
    .map((s) => s.attributes["tools.selection"]);
  expect(selections).toEqual(["matched", "matched"]);
});
