import { expect, test } from "bun:test";

import { fakeClock } from "@june/core";
import { ModelError } from "@june/errors";

import type { Chunk, ILogger, ITracer, LogFields, ModelRequest } from "../core/index.ts";
import { type GatewayOptions, ModelGateway, type ModelStreamProvider } from "./model-gateway.ts";
import { ModelProviderError } from "./model-provider-error.ts";

const request: ModelRequest = {
  envelope: { userId: "u1", sessionId: "s1", traceId: "trace-1", principal: "user" },
  messages: [{ role: "user", content: "hi" }],
};
const models = { main: "big", small: "tiny" };
const hello: Chunk = { type: "delta", text: "hello" };
const usage = (model: string): Chunk => ({
  type: "usage",
  usage: { inputTokens: 1, outputTokens: 1 },
  model,
});
const down = new ModelProviderError("Model provider is unavailable", 503);
const limited = new ModelProviderError("Model provider rate limit reached", 429);

type Step = Chunk | { readonly delayMs: number } | { readonly fail: Error };
type Script = readonly Step[];

function harness(scripts: Record<string, Script | (() => Script)>, options: GatewayOptions = {}) {
  const clock = fakeClock();
  const calls: string[] = [];
  const logs: { message: string; fields: LogFields | undefined }[] = [];
  const counts: {
    name: string;
    labels: Readonly<Record<string, string>> | undefined;
    by?: number | undefined;
  }[] = [];
  const observed: {
    name: string;
    value: number;
    labels: Readonly<Record<string, string>> | undefined;
  }[] = [];
  const provider: ModelStreamProvider = {
    async *stream(_req, model) {
      calls.push(model);
      const script = scripts[model] ?? [];
      for (const step of typeof script === "function" ? script() : script) {
        if ("fail" in step) throw step.fail;
        if ("delayMs" in step) {
          await Bun.sleep(step.delayMs);
          continue;
        }
        yield step;
      }
    },
  };
  const tracer: ITracer = { startSpan: () => ({ setAttribute() {}, setError() {}, end() {} }) };
  const logger = {
    info: (message: string, fields?: LogFields) => void logs.push({ message, fields }),
    warn: (message: string, fields?: LogFields) => void logs.push({ message, fields }),
    debug() {},
    error() {},
    child: () => logger,
  } as ILogger;
  const gateway = new ModelGateway(provider, models, tracer, clock, {
    fallbackModel: "backup",
    audit: { append: async () => {} },
    logger,
    metrics: {
      counter: (name, labels, by) => void counts.push({ name, labels, by }),
      histogram: (name, value, labels) => void observed.push({ name, value, labels }),
    },
    ...options,
  });
  return { gateway, calls, clock, logs, counts, observed };
}

async function collect(it: AsyncIterable<Chunk>): Promise<Chunk[]> {
  const out: Chunk[] = [];
  for await (const c of it) out.push(c);
  return out;
}

const backupOk: Chunk[] = [hello, usage("backup")];

test("a dead primary trips the breaker: the next call skips it and goes straight to the fallback", async () => {
  const { gateway, calls, counts, observed } = harness({ big: [{ fail: down }], backup: backupOk });

  for (let i = 0; i < 3; i++) await collect(gateway.stream(request, "main"));
  expect(calls.filter((m) => m === "big")).toHaveLength(3);
  const fourth = await collect(gateway.stream(request, "main"));

  expect(fourth).toEqual(backupOk);
  expect(calls.filter((m) => m === "big")).toHaveLength(3);
  expect(counts.filter((c) => c.name === "model.breaker.transition")).toEqual([
    {
      name: "model.breaker.transition",
      labels: { model: "big", from: "closed", to: "open" },
      by: undefined,
    },
  ]);
  // The breaker state is observed on each transition: open is 2.
  expect(observed.filter((o) => o.name === "model.breaker.state")).toEqual([
    { name: "model.breaker.state", value: 2, labels: { model: "big" } },
  ]);
});

test("each call's token usage is counted by model and direction", async () => {
  const { gateway, counts } = harness({ big: [hello, usage("big")] });

  await collect(gateway.stream(request, "main"));

  expect(counts.filter((c) => c.name === "model.tokens")).toEqual([
    { name: "model.tokens", labels: { model: "big", direction: "input" }, by: 1 },
    { name: "model.tokens", labels: { model: "big", direction: "output" }, by: 1 },
  ]);
});

test("retries on the same model count toward the breaker, so one call can trip it", async () => {
  const { gateway, calls } = harness(
    { big: [{ fail: down }], backup: backupOk },
    { retry: { maxRetries: 2, baseDelayMs: 1, maxDelayMs: 2 } },
  );

  await collect(gateway.stream(request, "main"));
  await collect(gateway.stream(request, "main"));

  expect(calls).toEqual(["big", "big", "big", "backup", "backup"]);
});

test("with the breaker open and no fallback the call fails with a retryable ModelError", async () => {
  const { gateway, calls } = harness({ big: [{ fail: down }] }, { fallbackModel: undefined });
  for (let i = 0; i < 3; i++) await collect(gateway.stream(request, "main")).catch(() => undefined);

  const error = await collect(gateway.stream(request, "main")).catch((e: unknown) => e);

  expect(error).toBeInstanceOf(ModelError);
  expect((error as ModelError).retryable).toBe(true);
  expect(calls).toHaveLength(3);
});

test("a successful half-open probe closes the breaker", async () => {
  let primaryUp = false;
  const { gateway, calls, clock, logs } = harness({
    big: () => (primaryUp ? [hello, usage("big")] : [{ fail: down }]),
    backup: backupOk,
  });
  for (let i = 0; i < 3; i++) await collect(gateway.stream(request, "main"));
  primaryUp = true;
  clock.advance(30_000);

  const probe = await collect(gateway.stream(request, "main"));
  const after = await collect(gateway.stream(request, "main"));

  expect(probe).toEqual([hello, usage("big")]);
  expect(after).toEqual([hello, usage("big")]);
  expect(calls.filter((m) => m === "big")).toHaveLength(5);
  expect(logs.map((l) => l.fields?.["to"])).toEqual(["open", "half_open", "closed"]);
});

test("a failed half-open probe reopens the breaker", async () => {
  const { gateway, calls, clock } = harness({ big: [{ fail: down }], backup: backupOk });
  for (let i = 0; i < 3; i++) await collect(gateway.stream(request, "main"));
  clock.advance(30_000);

  await collect(gateway.stream(request, "main"));
  await collect(gateway.stream(request, "main"));

  expect(calls.filter((m) => m === "big")).toHaveLength(4);
});

test("breaker state is per model", async () => {
  const { gateway, calls } = harness({
    big: [{ fail: down }],
    tiny: [hello, usage("tiny")],
    backup: backupOk,
  });
  for (let i = 0; i < 3; i++) await collect(gateway.stream(request, "main"));

  const chunks = await collect(gateway.stream(request, "small"));

  expect(chunks).toEqual([hello, usage("tiny")]);
  expect(calls.at(-1)).toBe("tiny");
});

test("429 and 5xx are retried on the same model before the first chunk", async () => {
  let attempts = 0;
  const { gateway, calls } = harness(
    {
      big: () =>
        ++attempts < 3 ? [{ fail: attempts === 1 ? limited : down }] : [hello, usage("big")],
    },
    { retry: { maxRetries: 2, baseDelayMs: 1, maxDelayMs: 2 } },
  );

  const chunks = await collect(gateway.stream(request, "main"));

  expect(chunks).toEqual([hello, usage("big")]);
  expect(calls).toEqual(["big", "big", "big"]);
});

test("other errors are not retried", async () => {
  const { gateway, calls } = harness(
    {
      big: [{ fail: new ModelProviderError("Model provider rejected credentials", 401) }],
      backup: backupOk,
    },
    { retry: { maxRetries: 2, baseDelayMs: 1, maxDelayMs: 2 } },
  );

  await collect(gateway.stream(request, "main"));

  expect(calls).toEqual(["big", "backup"]);
});

test("a failure after the first chunk is never retried", async () => {
  const { gateway, calls } = harness(
    { big: [hello, { fail: down }], backup: backupOk },
    { retry: { maxRetries: 2, baseDelayMs: 1, maxDelayMs: 2 } },
  );

  const error = await collect(gateway.stream(request, "main")).catch((e: unknown) => e);

  expect(error).toBe(down);
  expect(calls).toEqual(["big"]);
});

test("a stalled stream is cut at the deadline with a retryable ModelError and counted by the breaker", async () => {
  const { gateway, calls } = harness(
    { big: [hello, { delayMs: 500 }, usage("big")], backup: backupOk },
    { deadlineMs: 30 },
  );
  const seen: Chunk[] = [];
  const stall = async () => {
    for await (const c of gateway.stream(request, "main")) seen.push(c);
  };

  for (let i = 0; i < 3; i++) {
    const error = await stall().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ModelError);
    expect((error as ModelError).retryable).toBe(true);
  }
  const fourth = await collect(gateway.stream(request, "main"));

  expect(fourth).toEqual(backupOk);
  expect(calls.filter((m) => m === "big")).toHaveLength(3);
});

test("a deadline hit before the first chunk is a retryable ModelError, not a fallback", async () => {
  const { gateway, calls } = harness(
    { big: [{ delayMs: 500 }, hello], backup: backupOk },
    { deadlineMs: 30 },
  );

  const error = await collect(gateway.stream(request, "main")).catch((e: unknown) => e);

  expect(error).toBeInstanceOf(ModelError);
  expect((error as ModelError).retryable).toBe(true);
  expect(calls).toEqual(["big"]);
});

test("a client abort neither trips the breaker nor wedges a half-open probe", async () => {
  const { gateway, calls, clock } = harness({ big: [{ fail: down }], backup: backupOk });
  for (let i = 0; i < 3; i++) await collect(gateway.stream(request, "main"));
  clock.advance(30_000);
  const controller = new AbortController();
  controller.abort();
  await collect(gateway.stream({ ...request, signal: controller.signal }, "main")).catch(
    () => undefined,
  );

  await collect(gateway.stream(request, "main"));

  expect(calls.filter((m) => m === "big")).toHaveLength(5);
});
