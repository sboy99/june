import { afterEach, expect, test } from "bun:test";

import { fakeClock } from "@june/core";

import type { Chunk, ITracer, ITraceSpanOptions, ModelRequest } from "../core";
import { type LocalLlmServer, startLocalLlmServer } from "./local-llm-server.ts";
import { ModelGateway } from "./model-gateway.ts";
import { ModelProviderError } from "./model-provider-error.ts";
import { OpenAiCompatProvider } from "./open-ai-compat-provider.ts";

const fixture = (name: string) => Bun.file(new URL(`./fixtures/${name}`, import.meta.url)).text();

const request: ModelRequest = {
  envelope: { userId: "u1", sessionId: "s1", traceId: "trace-1", principal: "user" },
  messages: [{ role: "user", content: "say hello please" }],
};
const models = { main: "big-model", small: "tiny-model" };

let server: LocalLlmServer | undefined;
afterEach(() => server?.stop());

interface RecordedSpan {
  traceId: string | undefined;
  attributes: Record<string, string | number | boolean>;
  status: { code: "ok" | "error"; message?: string };
  ended: boolean;
}

/** Recording tracer; modules may not import `obs`, so the test supplies its own ITracer. */
function recordingTracer() {
  const spans: RecordedSpan[] = [];
  const tracer: ITracer = {
    startSpan(_name: string, options: ITraceSpanOptions = {}) {
      const span: RecordedSpan = {
        traceId: options.traceId,
        attributes: { ...options.attributes },
        status: { code: "ok" },
        ended: false,
      };
      spans.push(span);
      return {
        setAttribute: (key, value) => void (span.attributes[key] = value),
        setError: (message) => void (span.status = { code: "error", message }),
        end: () => void (span.ended = true),
      };
    },
  };
  return { spans, tracer };
}

function build(s: LocalLlmServer) {
  const { spans, tracer } = recordingTracer();
  const provider = new OpenAiCompatProvider({ baseUrl: s.baseUrl, apiKey: "sk-secret-CANARY" });
  return { exporter: { spans }, gateway: new ModelGateway(provider, models, tracer, fakeClock()) };
}

async function collect(it: AsyncIterable<Chunk>): Promise<Chunk[]> {
  const out: Chunk[] = [];
  for await (const c of it) out.push(c);
  return out;
}

test("streams deltas in order then reports server usage", async () => {
  server = startLocalLlmServer({ body: await fixture("with-usage.sse") });
  const { gateway } = build(server);

  const chunks = await collect(gateway.stream(request, "main"));

  expect(chunks).toEqual([
    { type: "delta", text: "Hel" },
    { type: "delta", text: "lo" },
    { type: "usage", usage: { inputTokens: 11, outputTokens: 2 }, model: "big-model" },
  ]);
});

test("the chat span carries the prompt version id of the request", async () => {
  server = startLocalLlmServer({ body: await fixture("with-usage.sse") });
  const { gateway, exporter } = build(server);

  await collect(gateway.stream({ ...request, promptVersionId: "abc123" }, "main"));

  expect(exporter.spans[0]!.attributes["prompt.version_id"]).toBe("abc123");
});

test("the chat span has no prompt version attribute when the request names none", async () => {
  server = startLocalLlmServer({ body: await fixture("with-usage.sse") });
  const { gateway, exporter } = build(server);

  await collect(gateway.stream(request, "main"));

  expect(exporter.spans[0]!.attributes).not.toHaveProperty("prompt.version_id");
});

test("sends bearer key, stream flag and include_usage", async () => {
  server = startLocalLlmServer({ body: await fixture("with-usage.sse") });
  await collect(build(server).gateway.stream(request, "main"));

  const sent = server.requests[0]!;
  expect(sent.headers.get("authorization")).toBe("Bearer sk-secret-CANARY");
  expect(sent.body).toMatchObject({
    model: "big-model",
    stream: true,
    stream_options: { include_usage: true },
    messages: [{ role: "user", content: "say hello please" }],
  });
});

test("resolves the small Tier to the small model", async () => {
  server = startLocalLlmServer({ body: await fixture("with-usage.sse") });
  await collect(build(server).gateway.stream(request, "small"));

  expect(server.requests[0]!.body).toMatchObject({ model: "tiny-model" });
});

test("estimates usage at chars/4 when the server omits it", async () => {
  server = startLocalLlmServer({ body: await fixture("no-usage.sse") });
  const chunks = await collect(build(server).gateway.stream(request, "main"));

  // "say hello please" = 16 chars -> 4; "Hello world" = 11 chars -> 3
  expect(chunks.at(-1)).toEqual({
    type: "usage",
    usage: { inputTokens: 4, outputTokens: 3 },
    model: "big-model",
  });
});

test("provider failure becomes a typed error without raw provider text", async () => {
  server = startLocalLlmServer({
    status: 401,
    contentType: "application/json",
    body: '{"error":{"message":"bad key sk-secret-CANARY"}}',
  });
  const { gateway, exporter } = build(server);

  const error = await collect(gateway.stream(request, "main")).catch((e: unknown) => e);

  expect(error).toBeInstanceOf(ModelProviderError);
  const typed = error as ModelProviderError;
  expect(typed.status).toBe(401);
  expect(typed.message).not.toContain("CANARY");
  expect(exporter.spans[0]?.status.code).toBe("error");
  expect(JSON.stringify(exporter.spans)).not.toContain("CANARY");
});

test("network failure becomes a typed error", async () => {
  server = startLocalLlmServer({ body: "" });
  const { gateway } = build(server);
  server.stop();

  const error = await collect(gateway.stream(request, "main")).catch((e: unknown) => e);

  expect(error).toBeInstanceOf(ModelProviderError);
});

test("emits one span per call with model and token attributes", async () => {
  server = startLocalLlmServer({ body: await fixture("with-usage.sse") });
  const { gateway, exporter } = build(server);

  await collect(gateway.stream(request, "main"));

  expect(exporter.spans).toHaveLength(1);
  const span = exporter.spans[0]!;
  expect(span.traceId).toBe("trace-1");
  expect(span.attributes).toMatchObject({
    "gen_ai.operation.name": "chat",
    "gen_ai.request.model": "big-model",
    "gen_ai.usage.input_tokens": 11,
    "gen_ai.usage.output_tokens": 2,
  });
  expect(span.status.code).toBe("ok");
});

test("the chat span says why the reply stopped", async () => {
  server = startLocalLlmServer({ body: await fixture("with-usage.sse") });
  const answered = build(server);
  await collect(answered.gateway.stream(request, "main"));
  server.stop();
  server = startLocalLlmServer({ body: await fixture("tool-calls.sse") });
  const called = build(server);
  await collect(called.gateway.stream(request, "main"));

  const reason = "gen_ai.response.finish_reason";
  expect(answered.exporter.spans[0]!.attributes[reason]).toBe("end_turn");
  expect(called.exporter.spans[0]!.attributes[reason]).toBe("tool_use");
});
