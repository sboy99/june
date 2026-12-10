import { expect, test } from "bun:test";

import type { ModelRequest } from "../core/index.ts";
import { OpenAiCompatProvider } from "./open-ai-compat-provider.ts";

const request: ModelRequest = {
  envelope: { userId: "u1", sessionId: "s1", traceId: "trace-1", principal: "user" },
  messages: [{ role: "user", content: "hi" }],
};
const sse = (...payloads: object[]) =>
  [...payloads.map((p) => `data: ${JSON.stringify(p)}\n\n`), "data: [DONE]\n\n"].join("");

test("reports reasoning once as thinking before the first answer text", async () => {
  const body = sse(
    { choices: [{ delta: { role: "assistant", reasoning_content: "thinking" } }] },
    { choices: [{ delta: { reasoning_content: " more" } }] },
    { choices: [{ delta: { content: "hello" } }] },
  );
  const provider = new OpenAiCompatProvider({
    baseUrl: "http://llm.test",
    apiKey: "k",
    fetch: (async () => new Response(body)) as unknown as typeof fetch,
  });

  const types: string[] = [];
  for await (const chunk of provider.stream(request, "m")) types.push(chunk.type);

  expect(types).toEqual(["thinking", "delta", "usage"]);
});
