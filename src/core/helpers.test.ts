import { expect, test } from "bun:test";

import { MAX_ERROR_TEXT_LENGTH, safeErrorText, sha256Hex } from "@june/core";

test("sha256Hex hashes text to the known SHA-256 digest", async () => {
  expect(await sha256Hex("abc")).toBe(
    "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
  );
});

test("safeErrorText keeps the class name and bounds the message", () => {
  const text = safeErrorText(new TypeError("x".repeat(5_000)));
  expect(text.startsWith("TypeError: ")).toBe(true);
  expect(text.length).toBeLessThanOrEqual(MAX_ERROR_TEXT_LENGTH);
});

test("safeErrorText never echoes a non-Error value", () => {
  expect(safeErrorText({ apiKey: "sk-secret" })).toBe("UnknownError");
  expect(safeErrorText("sk-secret")).toBe("UnknownError");
});
