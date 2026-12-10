import { describe, expect, test } from "bun:test";

import { ConfigError } from "@june/errors";

import { SecretStore } from "./secret-store.ts";
import { type StartupProbes, validateStartup } from "./startup.ts";

const GOOD_ENV: Record<string, string> = {
  JUNE_LLM_BASE_URL: "https://llm.example.com/v1",
  JUNE_LLM_API_KEY: "key",
  JUNE_LLM_MODEL_MAIN: "m",
  JUNE_EMBED_MODEL: "e",
  JUNE_EMBED_DIM: "8",
};
const HEALTHY: StartupProbes = {
  isReadable: async () => true,
  isWritableDir: async () => true,
  commandExists: () => true,
};

const run = (env: Record<string, string>, probes: Partial<StartupProbes> = {}) =>
  validateStartup({ env, secrets: new SecretStore(env), probes: { ...HEALTHY, ...probes } });

const failureOf = async (promise: Promise<unknown>): Promise<ConfigError> => {
  const error = await promise.then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(ConfigError);
  return error as ConfigError;
};

describe("validateStartup", () => {
  test("passes for a complete, healthy environment", async () => {
    await run(GOOD_ENV);
  });

  test("names every bad variable at once, across loaders", async () => {
    const error = await failureOf(
      run({
        ...GOOD_ENV,
        PORT: "nope",
        JUNE_LLM_BASE_URL: "not a url",
        JUNE_EMBED_DIM: "0",
        JUNE_MEMORY_TOKENS: "-1",
      }),
    );
    expect([...error.variables].sort()).toEqual([
      "JUNE_EMBED_BASE_URL",
      "JUNE_EMBED_DIM",
      "JUNE_LLM_BASE_URL",
      "JUNE_MEMORY_TOKENS",
      "PORT",
    ]);
  });

  test("startup checks the Session summary cap", async () => {
    const error = await failureOf(run({ ...GOOD_ENV, JUNE_SUMMARY_TOKENS: "0" }));
    expect(error.variables).toEqual(["JUNE_SUMMARY_TOKENS"]);
  });

  test("startup checks the Memory relevance floor", async () => {
    const error = await failureOf(run({ ...GOOD_ENV, JUNE_MEMORY_MIN_RELEVANCE: "2" }));
    expect(error.variables).toEqual(["JUNE_MEMORY_MIN_RELEVANCE"]);
  });

  test("names a bad window or reserve variable", async () => {
    const error = await failureOf(
      run({
        ...GOOD_ENV,
        JUNE_LLM_OUTPUT_RESERVE_TOKENS: "0",
        JUNE_LLM_WINDOW_TOKENS_FALLBACK: "lots",
      }),
    );
    expect([...error.variables].sort()).toEqual([
      "JUNE_LLM_OUTPUT_RESERVE_TOKENS",
      "JUNE_LLM_WINDOW_TOKENS_FALLBACK",
    ]);
  });

  test("lists missing required variables together", async () => {
    const error = await failureOf(run({}));
    expect(error.variables).toEqual(
      expect.arrayContaining([
        "JUNE_LLM_BASE_URL",
        "JUNE_LLM_API_KEY",
        "JUNE_LLM_MODEL_MAIN",
        "JUNE_EMBED_MODEL",
        "JUNE_EMBED_DIM",
      ]),
    );
  });

  test("the message names the variables and never echoes a value", async () => {
    const error = await failureOf(run({ ...GOOD_ENV, PORT: "secret-looking-value" }));
    expect(error.message).toContain("PORT");
    expect(error.message).not.toContain("secret-looking-value");
  });

  test("reports unreadable soul file, unwritable db directory and missing docker alongside env errors", async () => {
    const error = await failureOf(
      run(
        { ...GOOD_ENV, JUNE_MEMORY_TOKENS: "0" },
        {
          isReadable: async () => false,
          isWritableDir: async () => false,
          commandExists: () => false,
        },
      ),
    );
    expect([...error.variables].sort()).toEqual([
      "JUNE_DB_PATH",
      "JUNE_MEMORY_TOKENS",
      "JUNE_SOUL_FILE",
      "docker",
    ]);
  });

  test("skips the docker check when no tools run (fake model)", async () => {
    await run({ JUNE_FAKE_MODEL: "1" }, { commandExists: () => false });
  });

  test("fake model needs no LLM or embed variables", async () => {
    await run({ JUNE_FAKE_MODEL: "1" });
  });

  test("a required secret that is not set is reported by name", async () => {
    const { JUNE_LLM_API_KEY: _omit, ...withoutKey } = GOOD_ENV;
    const error = await failureOf(run(withoutKey));
    expect(error.variables).toContain("JUNE_LLM_API_KEY");
  });

  test("a secret outside its declared scope is reported", async () => {
    const error = await failureOf(
      validateStartup({
        env: GOOD_ENV,
        secrets: new SecretStore(GOOD_ENV, { JUNE_LLM_API_KEY: ["embed"] }),
        probes: HEALTHY,
      }),
    );
    expect(error.variables).toContain("JUNE_LLM_API_KEY");
  });

  test("extra secret reads (MCP servers) are checked too", async () => {
    const error = await failureOf(
      validateStartup({
        env: GOOD_ENV,
        secrets: new SecretStore(GOOD_ENV),
        probes: HEALTHY,
        extraSecretReads: [{ name: "MCP_TOKEN", scope: "mcp:x" }],
      }),
    );
    expect(error.variables).toEqual(["MCP_TOKEN"]);
  });
});
