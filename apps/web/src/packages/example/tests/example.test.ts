import { expect, test } from "vitest";
import { greet } from "../index.ts";

test("greets a survivor by name, ignoring surrounding space", () => {
  expect(greet("  Ellie ")).toBe("Stay close, Ellie.");
});
