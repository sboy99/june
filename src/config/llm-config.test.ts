import { expect, test } from "bun:test";

import { loadLlmConfig } from "./llm-config.ts";

const required = {
  JUNE_LLM_BASE_URL: "https://api.example.com/v1",
  JUNE_LLM_API_KEY: "sk-test-CANARY",
  JUNE_LLM_MODEL_MAIN: "big-model",
};

test("applies defaults: small Tier uses the main model and no Fallback", () => {
  const llm = loadLlmConfig(required);
  expect(llm).toEqual({
    baseUrl: "https://api.example.com/v1",
    mainModel: "big-model",
    smallModel: "big-model",
    fallbackModel: undefined,
    timeoutMs: 15_000,
    rateLimitPerMin: undefined,
  });
});

test("reads small model, Fallback and timeout from env", () => {
  const llm = loadLlmConfig({
    ...required,
    JUNE_LLM_MODEL_SMALL: "tiny",
    JUNE_LLM_MODEL_FALLBACK: "backup",
    JUNE_LLM_TIMEOUT_MS: "500",
  });
  expect(llm).toMatchObject({ smallModel: "tiny", fallbackModel: "backup", timeoutMs: 500 });
});

test("does not expose the API key in the config", () => {
  expect(JSON.stringify(loadLlmConfig(required))).not.toContain("CANARY");
});

test.each(["JUNE_LLM_BASE_URL", "JUNE_LLM_API_KEY", "JUNE_LLM_MODEL_MAIN"])(
  "fails naming %s when it is missing",
  (name) => {
    const env: Record<string, string> = { ...required };
    delete env[name];
    expect(() => loadLlmConfig(env)).toThrow(new RegExp(name));
  },
);

test("fails naming the base URL when it is malformed, without echoing the value", () => {
  let message = "";
  try {
    loadLlmConfig({ ...required, JUNE_LLM_BASE_URL: "not-a-url-SECRETISH" });
  } catch (error) {
    message = (error as Error).message;
  }
  expect(message).toContain("JUNE_LLM_BASE_URL");
  expect(message).not.toContain("SECRETISH");
});

test("rejects a non-positive timeout", () => {
  expect(() => loadLlmConfig({ ...required, JUNE_LLM_TIMEOUT_MS: "0" })).toThrow(
    /JUNE_LLM_TIMEOUT_MS/,
  );
});

test("names every bad variable at once", () => {
  expect(() => loadLlmConfig({})).toThrow(
    /JUNE_LLM_BASE_URL.*JUNE_LLM_API_KEY.*JUNE_LLM_MODEL_MAIN/,
  );
});

test("reads JUNE_LLM_RATE_LIMIT_PER_MIN, treats blank as unset and rejects a non-positive value", () => {
  expect(loadLlmConfig({ ...required, JUNE_LLM_RATE_LIMIT_PER_MIN: "35" }).rateLimitPerMin).toBe(
    35,
  );
  expect(
    loadLlmConfig({ ...required, JUNE_LLM_RATE_LIMIT_PER_MIN: "" }).rateLimitPerMin,
  ).toBeUndefined();
  expect(() => loadLlmConfig({ ...required, JUNE_LLM_RATE_LIMIT_PER_MIN: "0" })).toThrow(
    /JUNE_LLM_RATE_LIMIT_PER_MIN/,
  );
});
