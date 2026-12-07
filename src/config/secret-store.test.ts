import { test, expect } from "bun:test";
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
