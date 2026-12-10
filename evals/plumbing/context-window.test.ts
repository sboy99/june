import { afterEach, beforeEach, expect, test } from "bun:test";

import { createTestLoop } from "@app/api/shared/test-loop.ts";
import { assertContextFits, resolveWindows } from "@app/api/shared/windows.ts";
import { defaultUserPolicy, loadConfig } from "@june/config";
import { SoulProvider } from "@june/context";
import { estimateToolSpecsTokens, fakeClock } from "@june/core";
import type { ContextWindow, ModelRequest } from "@june/core";
import { ConfigError } from "@june/errors";
import { FakeModelGateway, type FakeStep } from "@june/gateway";
import { estimateMessagesTokens } from "@june/loop";
import { InMemorySpanExporter, Tracer } from "@june/obs";
import { JuneDb, SqliteAuditLog } from "@june/store";

import { createEvalApp } from "../support/eval-app.ts";
import { answer, createRunWorker, FIRE_MS, RUN_BUDGETS, seedSchedule } from "../support/runs.ts";

const USER_ID = "u1";
const WINDOW: ContextWindow = { windowTokens: 8000, reserveTokens: 1000 };
const INPUT_LIMIT = WINDOW.windowTokens - WINDOW.reserveTokens;
const PAST_TURNS = 12;
/** 2000 chars is 500 estimated tokens: twelve such Turns cannot all fit the 7000-token input budget. */
const longMessage = (n: number) => `turn ${n} `.padEnd(2000, "x");
const usage: FakeStep = {
  type: "usage",
  model: "fake",
  usage: { inputTokens: 1, outputTokens: 1 },
};
const reply: readonly FakeStep[] = [{ type: "delta", text: "ok" }, usage];
const LLM_ENV = {
  JUNE_LLM_BASE_URL: "http://127.0.0.1:1/v1",
  JUNE_LLM_API_KEY: "k",
  JUNE_LLM_MODEL_MAIN: "gpt-4o",
};

let db: JuneDb;
beforeEach(() => {
  db = JuneDb.open(":memory:");
});
afterEach(() => db.close());

const inputTokens = (request: ModelRequest) =>
  estimateMessagesTokens(request.messages) + estimateToolSpecsTokens(request.tools ?? []);

async function longConversationThenDelegate() {
  const gateway = FakeModelGateway.steps([
    ...Array.from({ length: PAST_TURNS }, () => reply),
    [
      { type: "tool_call", callId: "d1", toolName: "delegate_task", args: { task: "read a.txt" } },
      usage,
    ],
    [{ type: "tool_call", callId: "c1", toolName: "files.read", args: { path: "a.txt" } }, usage],
    [{ type: "delta", text: "it says y" }, usage],
    [{ type: "delta", text: "done" }, usage],
  ]);
  const evalApp = await createEvalApp({
    db,
    userId: USER_ID,
    gateway,
    window: WINDOW,
    sandbox: { files: { "/work/a.txt": "y".repeat(2000) } },
  });
  const created = await evalApp.app.request("/sessions", { method: "POST" });
  const { sessionId } = (await created.json()) as { sessionId: string };
  for (const content of [
    ...Array.from({ length: PAST_TURNS }, (_, n) => longMessage(n)),
    "ask a helper to read a.txt",
  ]) {
    const res = await evalApp.app.request(`/sessions/${sessionId}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ content }),
    });
    await res.text();
  }
  return { gateway, exporter: evalApp.exporter };
}

/** Hard Eval (spec exit criterion 2): `max_tokens` is the reserve and the input fits `window − reserve`. */
test("every Loop request of a Turn and its sub-agent carries max_tokens = reserve and fits window − reserve", async () => {
  // Act
  const { gateway } = await longConversationThenDelegate();

  // Assert
  const requests = gateway.calls.map((c) => c.request);
  expect(requests.some((r) => r.envelope.principal === "subagent")).toBe(true);
  for (const request of requests) {
    expect(request.maxTokens).toBe(WINDOW.reserveTokens);
    expect(inputTokens(request)).toBeLessThanOrEqual(INPUT_LIMIT);
  }
});

test("the history budget is derived from the window: older Turns drop out, newer ones stay", async () => {
  const { gateway } = await longConversationThenDelegate();

  const lastTurn = gateway.calls[PAST_TURNS]!.request.messages.map((m) => m.content);
  expect(lastTurn).not.toContain(longMessage(0));
  expect(lastTurn).toContain(longMessage(PAST_TURNS - 1));
  expect(inputTokens(gateway.calls[PAST_TURNS]!.request)).toBeGreaterThan(INPUT_LIMIT - 1000);
});

test("the context.build span records the window and the reserve", async () => {
  const { exporter } = await longConversationThenDelegate();

  const build = exporter.spans.find((s) => s.name === "context.build")!;
  expect(build.attributes).toMatchObject({
    "context.window_tokens": 8000,
    "context.reserve_tokens": 1000,
  });
});

test("a scheduled Run's request carries max_tokens = reserve and fits window − reserve", async () => {
  const clock = fakeClock(FIRE_MS + 1000);
  const gateway = FakeModelGateway.steps(answer("done"));
  await seedSchedule(db, USER_ID);
  const { worker, scheduler } = await createRunWorker({
    db,
    gateway,
    clock,
    userId: USER_ID,
    window: WINDOW,
  });

  await scheduler.tick(clock.ms);
  await worker.runner.drain();

  expect(gateway.calls).toHaveLength(1);
  expect(gateway.calls[0]!.request.maxTokens).toBe(WINDOW.reserveTokens);
  expect(inputTokens(gateway.calls[0]!.request)).toBeLessThanOrEqual(INPUT_LIMIT);
});

test("startup windows: an env override beats the table, an unknown model gets 32000 and one warning, the Fallback caps both Tiers", () => {
  const warnings: string[] = [];
  const warn = (message: string) => warnings.push(message);
  const resolve = (env: Record<string, string>) =>
    resolveWindows({ config: loadConfig(env), env, warn });

  expect(resolve(LLM_ENV).main.windowTokens).toBe(128_000);
  expect(resolve({ ...LLM_ENV, JUNE_LLM_WINDOW_TOKENS_MAIN: "64000" }).main.windowTokens).toBe(
    64_000,
  );
  expect(warnings).toEqual([]);

  const unknown = resolve({ ...LLM_ENV, JUNE_LLM_MODEL_MAIN: "mystery-model" });
  expect(unknown.main.windowTokens).toBe(32_000);
  expect(unknown.small.windowTokens).toBe(32_000);
  expect(warnings).toHaveLength(1);
  expect(warnings[0]).toContain("mystery-model");

  const capped = resolve({
    ...LLM_ENV,
    JUNE_LLM_MODEL_FALLBACK: "fallback-model",
    JUNE_LLM_WINDOW_TOKENS_FALLBACK: "16000",
  });
  expect(capped.main.windowTokens).toBe(16_000);
  expect(capped.small.windowTokens).toBe(16_000);
});

test("a window too small for the reserve, Soul, pinned toolset and minimum history fails startup with a ConfigError naming the variable", async () => {
  const env = { ...LLM_ENV, JUNE_LLM_WINDOW_TOKENS_MAIN: "6000" };
  const windows = resolveWindows({ config: loadConfig(env), env, warn: () => {} });
  const soul = await SoulProvider.load("soul", async () => "s".repeat(4000));
  const { loop } = createTestLoop({
    gateway: new FakeModelGateway([]),
    audit: new SqliteAuditLog(db),
    tracer: new Tracer(new InMemorySpanExporter(), fakeClock()),
  });
  const policy = defaultUserPolicy(RUN_BUDGETS);

  let caught: unknown;
  try {
    assertContextFits(windows, soul, loop, policy);
  } catch (error) {
    caught = error;
  }

  expect(caught).toBeInstanceOf(ConfigError);
  expect((caught as ConfigError).variables).toContain("JUNE_LLM_WINDOW_TOKENS_MAIN");
  expect(() =>
    assertContextFits(
      resolveWindows({ config: loadConfig(LLM_ENV), env: LLM_ENV, warn: () => {} }),
      soul,
      loop,
      policy,
    ),
  ).not.toThrow();
});
