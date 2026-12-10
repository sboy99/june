import { expect, test } from "bun:test";

import { SecretStore } from "./secret-store.ts";

test("refuses a read with no tool scope", () => {
  const store = new SecretStore({ API_KEY: "sk-test-1" }, { API_KEY: ["web"] });
  expect(() => store.get("API_KEY", undefined)).toThrow(/scope/i);
});

test("refuses a read from a tool outside the scope table", () => {
  const store = new SecretStore({ API_KEY: "sk-test-1" }, { API_KEY: ["web"] });
  expect(() => store.get("API_KEY", "shell")).toThrow(/API_KEY/);
});

test("refuses every read while the scope table is empty", () => {
  const store = new SecretStore({ API_KEY: "sk-test-1" });
  expect(() => store.get("API_KEY", "web")).toThrow(/API_KEY/);
});

test("returns the secret to an allowed tool scope", () => {
  const store = new SecretStore({ API_KEY: "sk-test-1" }, { API_KEY: ["web"] });
  expect(store.get("API_KEY", "web")).toBe("sk-test-1");
});

test("default scope table lets the model scope read the LLM key", () => {
  const store = new SecretStore({ JUNE_LLM_API_KEY: "sk-test-1" });
  expect(store.get("JUNE_LLM_API_KEY", "model")).toBe("sk-test-1");
});

test("default scope table refuses the LLM key to any other scope", () => {
  const store = new SecretStore({ JUNE_LLM_API_KEY: "sk-test-1" });
  expect(() => store.get("JUNE_LLM_API_KEY", "web")).toThrow(/JUNE_LLM_API_KEY/);
  expect(() => store.get("JUNE_LLM_API_KEY", undefined)).toThrow(/JUNE_LLM_API_KEY/);
});

test("error messages never contain the secret value", () => {
  const store = new SecretStore({ API_KEY: "sk-test-CANARY" });
  let message = "";
  try {
    store.get("API_KEY", undefined);
  } catch (error) {
    message = (error as Error).message;
  }
  expect(message).not.toContain("CANARY");
  expect(message).toContain("API_KEY");
});
