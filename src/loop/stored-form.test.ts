import { expect, test } from "bun:test";

import { createStoredForm } from "./stored-form.ts";

const redact = (text: string): string => text.replaceAll("SECRET", "[REDACTED]");

test("a model-chosen name is redacted, then capped short", () => {
  const form = createStoredForm(redact, 1000);

  expect(form.name("run_SECRET")).toBe("run_[REDACTED]");
  expect(form.name("x".repeat(500)).length).toBeLessThan(100);
});

test("a secret cut by the name cap is redacted before the cut", () => {
  const form = createStoredForm(redact, 1000);
  const name = `${"x".repeat(60)}SECRET`;

  expect(form.name(name)).not.toContain("SEC");
});
