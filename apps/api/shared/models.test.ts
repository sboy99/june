import { expect, test } from "bun:test";

import { loadConfig, SecretStore } from "@june/config";
import { completeText, fakeClock } from "@june/core";
import { OpenAiCompatEmbedder } from "@june/gateway";
import { InMemorySpanExporter, Tracer } from "@june/obs";

import { createModels, FAKE_MODEL_REPLY } from "./models.ts";

const clock = fakeClock(0);
const tracer = new Tracer(new InMemorySpanExporter(), clock);
const audit = { append: async () => {} };

const build = (env: Record<string, string>) =>
  createModels({
    config: loadConfig(env),
    env,
    secrets: new SecretStore(env),
    tracer,
    clock,
    audit,
  });

test("JUNE_FAKE_MODEL=1 serves a full model call and embeddings offline, with no LLM or embed variables", async () => {
  const models = build({ JUNE_FAKE_MODEL: "1" });

  const response = await completeText(
    models.gateway,
    {
      envelope: { userId: "u", sessionId: "s", traceId: "t".repeat(32), principal: "user" },
      messages: [{ role: "user", content: "hi" }],
    },
    "main",
  );
  const [vector] = await models.embedder.embed(["hello"], models.embedVersion);

  expect(response.content).toBe(FAKE_MODEL_REPLY);
  expect(vector).toHaveLength(models.embedVersion.dim);
});

test("the fake gateway answers every call, not just the first", async () => {
  const models = build({ JUNE_FAKE_MODEL: "1" });
  const request = {
    envelope: { userId: "u", sessionId: "s", traceId: "t".repeat(32), principal: "user" as const },
    messages: [],
  };

  const first = await completeText(models.gateway, request, "small");
  const second = await completeText(models.gateway, request, "small");

  expect(second.content).toBe(first.content);
});

test("without the flag the real provider and embedder are built from the environment", () => {
  const models = build({
    JUNE_LLM_BASE_URL: "https://llm.example.com/v1",
    JUNE_LLM_API_KEY: "k",
    JUNE_LLM_MODEL_MAIN: "m",
    JUNE_EMBED_MODEL: "e",
    JUNE_EMBED_DIM: "8",
  });

  expect(models.embedder).toBeInstanceOf(OpenAiCompatEmbedder);
  expect(models.embedVersion).toEqual({ model: "e", dim: 8 });
});
