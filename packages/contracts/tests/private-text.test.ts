import { expect, test } from "bun:test";

import { isPrivateText, redactPrivateText } from "@june/contracts/private-text";

test.each([
  ["a private key", "-----BEGIN RSA PRIVATE KEY-----\nMIIB\n-----END RSA PRIVATE KEY-----"],
  ["a bearer header", "Authorization: Bearer abcdef0123456789abcdef"],
  ["a JWT", "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0In0.abcDEF123_-xyz"],
  ["an OpenAI key", `sk-${"a1B2c3D4".repeat(3)}`],
  ["a June API token", `june_${"aB3_-".repeat(8)}`],
  ["a GitHub token", `ghp_${"a".repeat(36)}`],
  ["an AWS access key", "Rotate AKIAABCDEFGHIJKLMNOP today."],
  ["an email address", "Write to ada@example.com."],
  ["a phone number", "Call +44 20 7946 0958."],
  ["a card number", "visa 4111 1111 1111 1111"],
])("finds %s", (_, text) => {
  expect(isPrivateText(text)).toBe(true);
});

test.each([
  "Remind me to reset my password.",
  "password: hunter2",
  "The door token is 5512.",
  "My secret pin and ssn.",
  "A short sk-abc123def456 is no key.",
  "Order 4111 1111 1111 1112 failed its checksum.",
  "",
])("lets %j through", (text) => {
  expect(isPrivateText(text)).toBe(false);
});

test("answers the same when asked twice", () => {
  const text = "Write to ada@example.com.";

  expect([isPrivateText(text), isPrivateText(text)]).toEqual([true, true]);
});

test.each([
  ["Write to ada@example.com today.", "Write to [REDACTED:email] today."],
  ["visa 4111 1111 1111 1111", "visa [REDACTED:card]"],
  // Luhn-invalid: not a card, so it is left as written.
  ["Order 4111 1111 1111 1112.", "Order 4111 1111 1111 1112."],
  ["Authorization: Bearer abcdef0123456789abcdef", "Authorization: [REDACTED:bearer_token]"],
])("redacts %j", (text, redacted) => {
  expect(redactPrivateText(text)).toBe(redacted);
});
