import { expect, test } from "bun:test";

import { loadEmbedConfig, readEmbedApiKey } from "./embed-config.ts";
import { DEFAULT_SECRET_SCOPES, EMBED_SCOPE, SecretStore } from "./secret-store.ts";

const required = {
  JUNE_LLM_BASE_URL: "https://llm.example.com/v1",
  JUNE_EMBED_MODEL: "text-embedding-3-small",
  JUNE_EMBED_DIM: "1536",
};

test("defaults the base URL to the LLM one and builds the Embedding version", () => {
  expect(loadEmbedConfig(required)).toEqual({
    baseUrl: "https://llm.example.com/v1",
    version: { model: "text-embedding-3-small", dim: 1536 },
    timeoutMs: 15_000,
    type: "symmetric",
  });
});

test("reads JUNE_EMBED_TYPE=asymmetric and treats a blank type as symmetric", () => {
  expect(loadEmbedConfig({ ...required, JUNE_EMBED_TYPE: "asymmetric" }).type).toBe("asymmetric");
  expect(loadEmbedConfig({ ...required, JUNE_EMBED_TYPE: "" }).type).toBe("symmetric");
});

test("fails naming JUNE_EMBED_TYPE when it is neither symmetric nor asymmetric", () => {
  expect(() => loadEmbedConfig({ ...required, JUNE_EMBED_TYPE: "bidirectional" })).toThrow(
    /JUNE_EMBED_TYPE/,
  );
});

test("reads its own base URL and timeout", () => {
  const embed = loadEmbedConfig({
    ...required,
    JUNE_EMBED_BASE_URL: "http://localhost:11434/v1",
    JUNE_EMBED_TIMEOUT_MS: "500",
  });
  expect(embed).toMatchObject({ baseUrl: "http://localhost:11434/v1", timeoutMs: 500 });
});

test("treats a blank base URL as unset", () => {
  expect(loadEmbedConfig({ ...required, JUNE_EMBED_BASE_URL: "" }).baseUrl).toBe(
    "https://llm.example.com/v1",
  );
});

test.each(["JUNE_EMBED_MODEL", "JUNE_EMBED_DIM"])("fails naming %s when it is missing", (name) => {
  const env: Record<string, string> = { ...required };
  delete env[name];
  expect(() => loadEmbedConfig(env)).toThrow(new RegExp(name));
});

test.each(["0", "-3", "1.5", "abc"])("fails on JUNE_EMBED_DIM=%s without echoing it", (dim) => {
  const error = (() => {
    try {
      loadEmbedConfig({ ...required, JUNE_EMBED_DIM: dim });
    } catch (e) {
      return e as Error;
    }
  })();
  expect(error?.message).toBe("Invalid configuration: JUNE_EMBED_DIM");
});

test("fails naming JUNE_EMBED_BASE_URL when neither base URL is usable", () => {
  const env: Record<string, string> = { ...required };
  delete env.JUNE_LLM_BASE_URL;
  expect(() => loadEmbedConfig(env)).toThrow(/JUNE_EMBED_BASE_URL/);
  expect(() => loadEmbedConfig({ ...required, JUNE_EMBED_BASE_URL: "not a url" })).toThrow(
    /JUNE_EMBED_BASE_URL/,
  );
});

test("reads JUNE_EMBED_API_KEY under scope embed", () => {
  const env = { JUNE_EMBED_API_KEY: "sk-embed", JUNE_LLM_API_KEY: "sk-llm" };
  expect(readEmbedApiKey(new SecretStore(env), env)).toBe("sk-embed");
});

test("falls back to JUNE_LLM_API_KEY when no embed key is set", () => {
  const env = { JUNE_EMBED_API_KEY: "", JUNE_LLM_API_KEY: "sk-llm" };
  expect(readEmbedApiKey(new SecretStore(env), env)).toBe("sk-llm");
});

test("fails when neither key is set", () => {
  expect(() => readEmbedApiKey(new SecretStore({}), {})).toThrow(/JUNE_LLM_API_KEY is not set/);
});

test("only the embed and model scopes may read the keys", () => {
  const store = new SecretStore({ JUNE_EMBED_API_KEY: "k", JUNE_LLM_API_KEY: "k" });
  expect(() => store.get("JUNE_EMBED_API_KEY", "model")).toThrow(/not allowed/);
  expect(() => store.get("JUNE_EMBED_API_KEY", "files.read")).toThrow(/not allowed/);
  expect(DEFAULT_SECRET_SCOPES.JUNE_LLM_API_KEY).toEqual(["model", EMBED_SCOPE]);
});
