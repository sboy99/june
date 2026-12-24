import { expect, test } from "bun:test";

import { completeText, type ModelRequest } from "../core";
import { FakeModelGateway } from "./fake-model-gateway.ts";
import { ModelProviderError } from "./model-provider-error.ts";

const request: ModelRequest = {
  envelope: { userId: "u1", sessionId: "s1", traceId: "t", principal: "user" },
  messages: [{ role: "user", content: "hi" }],
};

test("replays scripted chunks and records the tier", async () => {
  const fake = new FakeModelGateway([
    { type: "delta", text: "a" },
    { type: "delta", text: "b" },
    { type: "usage", usage: { inputTokens: 1, outputTokens: 2 }, model: "fake" },
  ]);

  const response = await completeText(fake, request, "small");

  expect(response).toEqual({
    content: "ab",
    model: "fake",
    usage: { inputTokens: 1, outputTokens: 2 },
  });
  expect(fake.calls).toEqual([{ request, tier: "small" }]);
});

test("delays a step before emitting it", async () => {
  const fake = new FakeModelGateway([{ delayMs: 30 }, { type: "delta", text: "x" }]);
  const start = Date.now();

  await completeText(fake, request, "main");

  expect(Date.now() - start).toBeGreaterThanOrEqual(25);
});

test("fails mid-stream after earlier chunks were delivered", async () => {
  const fake = new FakeModelGateway([
    { type: "delta", text: "a" },
    { fail: new ModelProviderError("boom") },
  ]);
  const seen: string[] = [];

  const run = async () => {
    for await (const c of fake.stream(request, "main")) if (c.type === "delta") seen.push(c.text);
  };

  await expect(run()).rejects.toBeInstanceOf(ModelProviderError);
  expect(seen).toEqual(["a"]);
});

test("plays the Step a scripted message has reached, and the fallback for any other", async () => {
  const fake = FakeModelGateway.byMessage(
    new Map([["go", [[{ type: "delta", text: "one" }], [{ type: "delta", text: "two" }]]]]),
    [{ type: "delta", text: "canned" }],
  );
  const asked = (...messages: ModelRequest["messages"]) =>
    completeText(fake, { ...request, messages }, "main").then((response) => response.content);
  const go = { role: "user", content: "go" } as const;
  const called = { role: "assistant", content: "" } as const;

  expect(await asked(go)).toBe("one");
  expect(await asked(go, called)).toBe("two");
  expect(await asked({ role: "user", content: "hi" })).toBe("canned");
  // Past its script, a message is answered like any other.
  expect(await asked(go, called, called)).toBe("canned");
});
