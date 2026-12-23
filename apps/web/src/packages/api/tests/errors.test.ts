import { expect, test } from "vitest";
import { JuneError } from "../errors.ts";

test.each([
  [400, "validation"],
  [401, "unauthorized"],
  [403, "unauthorized"],
  [404, "not_found"],
  [409, "validation"],
  [422, "validation"],
  [429, "server"],
  [500, "server"],
  [503, "server"],
] as const)("maps HTTP %i to the %s kind", (status, kind) => {
  expect(JuneError.fromStatus(status, "boom").kind).toBe(kind);
});

test("keeps the status and the retry delay on the error", () => {
  const error = JuneError.fromStatus(429, "slow down", 30);

  expect(error).toBeInstanceOf(Error);
  expect(error).toMatchObject({ message: "slow down", status: 429, retryAfter: 30 });
});
