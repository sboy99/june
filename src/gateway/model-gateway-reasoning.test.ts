import { expect, test } from "bun:test";

import { fakeClock } from "@june/core";

import type { Chunk, ITracer, ModelRequest } from "../core/index.ts";
import { ModelGateway, type ModelStreamProvider } from "./model-gateway.ts";

const TIMEOUT_MS = 50;
const THINKING_MS = 150;

const request: ModelRequest = {
  envelope: { userId: "u1", sessionId: "s1", traceId: "trace-1", principal: "user" },
  messages: [{ role: "user", content: "reflect" }],
};
const tracer: ITracer = {
  startSpan: () => ({ setAttribute: () => {}, setError: () => {}, end: () => {} }),
};
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** A reasoning model: it reports progress at once, then thinks silently before the first answer text. */
const reasoningProvider: ModelStreamProvider = {
  async *stream(): AsyncGenerator<Chunk> {
    yield { type: "thinking" };
    await sleep(THINKING_MS);
    yield { type: "delta", text: "answer" };
  },
};

async function collect(it: AsyncIterable<Chunk>): Promise<Chunk[]> {
  const out: Chunk[] = [];
  for await (const chunk of it) out.push(chunk);
  return out;
}

test("does not time out a model that is reasoning before its first answer text", async () => {
  const gateway = new ModelGateway(
    reasoningProvider,
    { main: "m", small: "s" },
    tracer,
    fakeClock(),
    { timeoutMs: TIMEOUT_MS },
  );

  const chunks = await collect(gateway.stream(request, "small"));

  expect(chunks).toEqual([{ type: "thinking" }, { type: "delta", text: "answer" }]);
});

test("still times out a model that sends nothing at all", async () => {
  const silent: ModelStreamProvider = {
    async *stream(): AsyncGenerator<Chunk> {
      await sleep(THINKING_MS);
      yield { type: "delta", text: "late" };
    },
  };
  const gateway = new ModelGateway(silent, { main: "m", small: "s" }, tracer, fakeClock(), {
    timeoutMs: TIMEOUT_MS,
  });

  await expect(collect(gateway.stream(request, "small"))).rejects.toThrow(
    "Model provider timed out",
  );
});
