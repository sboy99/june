import { expect, test } from "bun:test";

import { fakeClock } from "@june/core";

import type { AuditEntry, Chunk, ITracer, ITraceSpanOptions, ModelRequest } from "../core/index.ts";
import { ModelGateway, type ModelStreamProvider } from "./model-gateway.ts";
import { ModelProviderError } from "./model-provider-error.ts";

const request: ModelRequest = {
  envelope: { userId: "u1", sessionId: "s1", traceId: "trace-1", principal: "user" },
  messages: [{ role: "user", content: "hi" }],
};
const models = { main: "big", small: "tiny" };
const TIMEOUT_MS = 30;

type Script = readonly (Chunk | { readonly delayMs: number } | { readonly fail: Error })[];

/** Provider scripted per model name; records which models were called. */
function scriptedProvider(scripts: Record<string, Script>) {
  const calls: { model: string; signal: AbortSignal | undefined }[] = [];
  const provider: ModelStreamProvider = {
    async *stream(req, model) {
      calls.push({ model, signal: req.signal });
      for (const step of scripts[model] ?? []) {
        if ("fail" in step) throw step.fail;
        if ("delayMs" in step) {
          await Bun.sleep(step.delayMs);
          continue;
        }
        yield step;
      }
    },
  };
  return { provider, calls };
}

function harness(
  scripts: Record<string, Script>,
  options: { fallbackModel: string | undefined } = { fallbackModel: "backup" },
) {
  const audits: AuditEntry[] = [];
  const spans: { name: string; options: ITraceSpanOptions }[] = [];
  const tracer: ITracer = {
    startSpan(name, options = {}) {
      spans.push({ name, options: { ...options } });
      return { setAttribute() {}, setError() {}, end() {} };
    },
  };
  const { provider, calls } = scriptedProvider(scripts);
  const gateway = new ModelGateway(provider, models, tracer, fakeClock(), {
    fallbackModel: options.fallbackModel,
    timeoutMs: TIMEOUT_MS,
    audit: { append: async (entry) => void audits.push(entry) },
  });
  return { gateway, calls, audits, spans };
}

async function collect(it: AsyncIterable<Chunk>): Promise<Chunk[]> {
  const out: Chunk[] = [];
  for await (const c of it) out.push(c);
  return out;
}

const hello: Chunk = { type: "delta", text: "hello" };
const usage = (model: string): Chunk => ({
  type: "usage",
  usage: { inputTokens: 1, outputTokens: 1 },
  model,
});
const down = new ModelProviderError("Model provider is unavailable", 503);

test("primary failing before the first chunk is served by the fallback with one audit row", async () => {
  const { gateway, calls, audits } = harness({
    big: [{ fail: down }],
    backup: [hello, usage("backup")],
  });

  const chunks = await collect(gateway.stream(request, "main"));

  expect(chunks).toEqual([hello, usage("backup")]);
  expect(calls.map((c) => c.model)).toEqual(["big", "backup"]);
  expect(audits).toHaveLength(1);
  expect(audits[0]).toMatchObject({ action: "model.fallback", envelope: request.envelope });
  expect(audits[0]!.payloadHash).toMatch(/^[0-9a-f]{64}$/);
});

test("primary silent past the timeout is served by the fallback", async () => {
  const { gateway, calls, audits } = harness({
    big: [{ delayMs: 500 }, hello],
    backup: [hello, usage("backup")],
  });

  const chunks = await collect(gateway.stream(request, "main"));

  expect(chunks).toEqual([hello, usage("backup")]);
  expect(calls.map((c) => c.model)).toEqual(["big", "backup"]);
  expect(calls[0]!.signal?.aborted).toBe(true);
  expect(audits).toHaveLength(1);
});

test("failure after the first chunk ends the stream with the error and no second model call", async () => {
  const { gateway, calls, audits } = harness({
    big: [hello, { fail: down }],
    backup: [hello, usage("backup")],
  });
  const seen: Chunk[] = [];

  const error = await (async () => {
    for await (const c of gateway.stream(request, "main")) seen.push(c);
  })().catch((e: unknown) => e);

  expect(seen).toEqual([hello]);
  expect(error).toBe(down);
  expect(calls.map((c) => c.model)).toEqual(["big"]);
  expect(audits).toHaveLength(0);
});

test("without a fallback model the primary error surfaces", async () => {
  const { gateway, calls, audits } = harness(
    { big: [{ fail: down }] },
    { fallbackModel: undefined },
  );

  const error = await collect(gateway.stream(request, "main")).catch((e: unknown) => e);

  expect(error).toBe(down);
  expect(calls).toHaveLength(1);
  expect(audits).toHaveLength(0);
});

test("without a fallback model a timeout surfaces as a model provider error", async () => {
  const { gateway } = harness({ big: [{ delayMs: 500 }, hello] }, { fallbackModel: undefined });

  const error = await collect(gateway.stream(request, "main")).catch((e: unknown) => e);

  expect(error).toBeInstanceOf(ModelProviderError);
});

test("when the fallback also fails its error surfaces", async () => {
  const backupDown = new ModelProviderError("Model provider rate limit reached", 429);
  const { gateway, calls } = harness({ big: [{ fail: down }], backup: [{ fail: backupDown }] });

  const error = await collect(gateway.stream(request, "main")).catch((e: unknown) => e);

  expect(error).toBe(backupDown);
  expect(calls).toHaveLength(2);
});

test("every attempt is a child span of the request's parent span", async () => {
  const { gateway, spans } = harness({ big: [{ fail: down }], backup: [hello, usage("backup")] });
  const parentSpan = { setAttribute() {}, setError() {}, end() {} };

  await collect(gateway.stream({ ...request, parentSpan }, "main"));

  expect(spans.map((s) => s.options.attributes?.["gen_ai.request.model"])).toEqual([
    "big",
    "backup",
  ]);
  expect(spans[0]!.options.parent).toBe(parentSpan);
  expect(spans[1]!.options.parent).toBe(parentSpan);
});

test("the timeout applies even when no gateway options besides the timeout are given", async () => {
  const { provider } = scriptedProvider({ big: [{ delayMs: 500 }, hello] });
  const tracer: ITracer = { startSpan: () => ({ setAttribute() {}, setError() {}, end() {} }) };
  const gateway = new ModelGateway(provider, models, tracer, fakeClock(), {
    timeoutMs: TIMEOUT_MS,
  });

  const error = await collect(gateway.stream(request, "main")).catch((e: unknown) => e);

  expect(error).toBeInstanceOf(ModelProviderError);
});

test("a client abort does not trigger the fallback", async () => {
  const controller = new AbortController();
  const { gateway, calls, audits } = harness({ big: [{ delayMs: 500 }, hello], backup: [hello] });
  setTimeout(() => controller.abort(), 5);

  const error = await collect(
    gateway.stream({ ...request, signal: controller.signal }, "main"),
  ).catch((e: unknown) => e);

  expect(error).toBeInstanceOf(Error);
  expect(calls.map((c) => c.model)).toEqual(["big"]);
  expect(audits).toHaveLength(0);
});
