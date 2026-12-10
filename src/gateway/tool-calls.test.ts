import { afterEach, expect, test } from "bun:test";

import { fakeClock } from "@june/core";

import { type Chunk, completeText, type ModelRequest, type ToolSpec } from "../core/index.ts";
import { FakeModelGateway } from "./fake-model-gateway.ts";
import { type LocalLlmServer, startLocalLlmServer } from "./local-llm-server.ts";
import { ModelGateway } from "./model-gateway.ts";
import { OpenAiCompatProvider } from "./open-ai-compat-provider.ts";

const fixture = (name: string) => Bun.file(new URL(`./fixtures/${name}`, import.meta.url)).text();
const envelope = { userId: "u1", sessionId: "s1", traceId: "t", principal: "user" } as const;
const tools: readonly ToolSpec[] = [
  { name: "files.read", description: "Read a file", parameters: { type: "object" } },
];
const request: ModelRequest = { envelope, messages: [{ role: "user", content: "go" }], tools };
const noopTracer = { startSpan: () => ({ setAttribute() {}, setError() {}, end() {} }) };

let server: LocalLlmServer | undefined;
afterEach(() => server?.stop());

const gatewayFor = (s: LocalLlmServer) =>
  new ModelGateway(
    new OpenAiCompatProvider({ baseUrl: s.baseUrl, apiKey: "k" }),
    { main: "big-model", small: "tiny-model" },
    noopTracer,
    fakeClock(),
  );

async function collect(it: AsyncIterable<Chunk>): Promise<Chunk[]> {
  const out: Chunk[] = [];
  for await (const c of it) out.push(c);
  return out;
}

test("assembles split tool_calls deltas into one whole tool_call per call", async () => {
  server = startLocalLlmServer({ body: await fixture("tool-calls.sse") });

  const chunks = await collect(gatewayFor(server).stream(request, "main"));

  expect(chunks).toEqual([
    { type: "delta", text: "Let me look." },
    { type: "tool_call", callId: "call_a", toolName: "files.read", args: { path: "a.txt" } },
    { type: "tool_call", callId: "call_b", toolName: "files.list", args: { dir: "/work" } },
    { type: "usage", usage: { inputTokens: 20, outputTokens: 9 }, model: "big-model" },
  ]);
});

test("sends tools in the OpenAI function format", async () => {
  server = startLocalLlmServer({ body: await fixture("tool-calls.sse") });
  await collect(gatewayFor(server).stream(request, "main"));

  expect(server.requests[0]!.body).toMatchObject({
    tools: [
      {
        type: "function",
        function: {
          name: "files__read",
          description: "Read a file",
          parameters: { type: "object" },
        },
      },
    ],
  });
});

test("sends assistant tool calls and tool results in the OpenAI message format", async () => {
  server = startLocalLlmServer({ body: await fixture("with-usage.sse") });
  const messages: ModelRequest["messages"] = [
    { role: "user", content: "go" },
    {
      role: "assistant",
      content: "",
      toolCalls: [{ callId: "call_a", toolName: "files.read", args: { path: "a.txt" } }],
    },
    { role: "tool", callId: "call_a", content: "hello" },
  ];

  await collect(gatewayFor(server).stream({ ...request, messages }, "main"));

  expect(server.requests[0]!.body).toMatchObject({
    messages: [
      { role: "user", content: "go" },
      {
        role: "assistant",
        content: "",
        tool_calls: [
          {
            id: "call_a",
            type: "function",
            function: { name: "files__read", arguments: '{"path":"a.txt"}' },
          },
        ],
      },
      { role: "tool", tool_call_id: "call_a", content: "hello" },
    ],
  });
});

test("flags a tool call with invalid argument JSON instead of throwing", async () => {
  server = startLocalLlmServer({ body: await fixture("tool-calls-invalid.sse") });

  const chunks = await collect(gatewayFor(server).stream(request, "main"));

  const call = chunks.find((c) => c.type === "tool_call");
  expect(call).toMatchObject({ callId: "call_x", toolName: "shell", args: {} });
  expect(call).toHaveProperty("argsError");
});

test("a request without tools sends no tools field", async () => {
  server = startLocalLlmServer({ body: await fixture("with-usage.sse") });
  await collect(gatewayFor(server).stream({ envelope, messages: request.messages }, "main"));

  expect(server.requests[0]!.body).not.toHaveProperty("tools");
});

test("falls back when the first attempt fails before any chunk, tool request included", async () => {
  const calls: string[] = [];
  const provider = {
    // eslint-disable-next-line require-yield
    async *stream(_r: ModelRequest, model: string): AsyncGenerator<Chunk> {
      calls.push(model);
      if (model === "big-model") throw new Error("down");
      yield { type: "tool_call", callId: "c", toolName: "files.read", args: {} };
    },
  };
  const gateway = new ModelGateway(
    provider,
    { main: "big-model", small: "s" },
    noopTracer,
    fakeClock(),
    {
      fallbackModel: "backup",
      audit: { append: async () => {} } as never,
    },
  );

  const chunks = await collect(gateway.stream(request, "main"));

  expect(calls).toEqual(["big-model", "backup"]);
  expect(chunks).toHaveLength(1);
});

test("plays a scripted multi-Step conversation, one Step per stream call", async () => {
  const fake = FakeModelGateway.steps([
    [{ type: "tool_call", callId: "c1", toolName: "files.read", args: { path: "a" } }],
    [{ type: "delta", text: "done" }],
  ]);

  const first = await collect(fake.stream(request, "main"));
  const second = await completeText(fake, request, "main");

  expect(first).toEqual([
    { type: "tool_call", callId: "c1", toolName: "files.read", args: { path: "a" } },
  ]);
  expect(second.content).toBe("done");
  expect(fake.calls).toHaveLength(2);
});

test("a scripted gateway fails loudly when more Steps are requested than scripted", async () => {
  const fake = FakeModelGateway.steps([[{ type: "delta", text: "only" }]]);
  await collect(fake.stream(request, "main"));

  await expect(collect(fake.stream(request, "main"))).rejects.toThrow("script exhausted");
});
