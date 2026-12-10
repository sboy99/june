import { expect, test } from "bun:test";

import { PiiPatternCheck, SecretPatternCheck, SizeCapCheck } from "./index.ts";

const CANARY_KEY = "sk-canary0123456789abcdefghijklmnop";

test("secret check redacts an OpenAI-style key and reports its kind", () => {
  const result = new SecretPatternCheck().check(`my key is ${CANARY_KEY} ok`);
  expect(result).toEqual({
    action: "redact",
    content: "my key is [REDACTED:openai_key] ok",
    redactions: [{ kind: "openai_key", count: 1 }],
  });
});

test("secret check recognises github, aws, jwt, bearer and PEM shapes", () => {
  const text = [
    "ghp_" + "a".repeat(36),
    "AKIAABCDEFGHIJKLMNOP",
    "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abcDEF123_-xyz",
    "Authorization: Bearer abcdef0123456789abcdef",
    "-----BEGIN RSA PRIVATE KEY-----\nMIIBOgIBAAJB\n-----END RSA PRIVATE KEY-----",
  ].join("\n");
  const result = new SecretPatternCheck().check(text);
  if (result.action !== "redact") throw new Error("expected redact");
  expect(result.redactions.map((r) => r.kind).sort()).toEqual(
    ["aws_key", "bearer_token", "github_token", "jwt", "private_key"].sort(),
  );
  expect(result.content).not.toContain("MIIBOgIBAAJB");
  expect(result.content).not.toContain("AKIAABCDEFGHIJKLMNOP");
});

test("secret check redacts a june API token", () => {
  const token = `june_${"aB3_-".repeat(8)}xyz`;
  const result = new SecretPatternCheck().check(`my token is ${token} ok`);
  expect(result).toEqual({
    action: "redact",
    content: "my token is [REDACTED:june_api_token] ok",
    redactions: [{ kind: "june_api_token", count: 1 }],
  });
});

test("secret check counts repeated hits of the same kind", () => {
  const result = new SecretPatternCheck().check(`${CANARY_KEY} and ${CANARY_KEY}x`);
  if (result.action !== "redact") throw new Error("expected redact");
  expect(result.redactions).toEqual([{ kind: "openai_key", count: 2 }]);
});

test("secret check redacts a key glued to preceding word characters", () => {
  const result = new SecretPatternCheck().check(`token=xxx${CANARY_KEY} end`);
  if (result.action !== "redact") throw new Error("expected redact");
  expect(result.content).not.toContain("canary0123456789");
  expect(result.redactions).toEqual([{ kind: "openai_key", count: 1 }]);
});

test("secret check passes clean text", () => {
  expect(new SecretPatternCheck().check("hello, the sky is blue")).toEqual({ action: "pass" });
});

test("pii check redacts emails, phone numbers and valid card numbers", () => {
  const result = new PiiPatternCheck().check(
    "mail a.b+c@example.co.uk, call +1 415-555-0132 or (415) 555 0199, card 4111 1111 1111 1111",
  );
  if (result.action !== "redact") throw new Error("expected redact");
  expect(result.content).toBe(
    "mail [REDACTED:email], call [REDACTED:phone] or [REDACTED:phone], card [REDACTED:card]",
  );
  expect(result.redactions).toEqual([
    { kind: "email", count: 1 },
    { kind: "card", count: 1 },
    { kind: "phone", count: 2 },
  ]);
});

test("pii check leaves Luhn-invalid card-like numbers alone", () => {
  expect(new PiiPatternCheck().check("order 4111 1111 1111 1112 shipped")).toEqual({
    action: "pass",
  });
});

test("pii check accepts dashed card numbers", () => {
  const result = new PiiPatternCheck().check("5500-0000-0000-0004");
  expect(result).toMatchObject({ action: "redact", content: "[REDACTED:card]" });
});

test("size cap denies input over the limit and passes at the limit", () => {
  const check = new SizeCapCheck(10);
  expect(check.check("x".repeat(10))).toEqual({ action: "pass" });
  expect(check.check("x".repeat(11)).action).toBe("deny");
});
