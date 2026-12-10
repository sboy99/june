import { expect, test } from "bun:test";

import { estimateTokens } from "./estimate-tokens.ts";

test("estimates one token per four characters, rounded up", () => {
  expect(estimateTokens("")).toBe(0);
  expect(estimateTokens("abcd")).toBe(1);
  expect(estimateTokens("abcde")).toBe(2);
});
