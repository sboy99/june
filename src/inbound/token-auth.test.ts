import { expect, test } from "bun:test";

import { fakeClock, fakeIds, sha256Hex } from "@june/core";
import { ConfigError } from "@june/errors";

import { FakeApiTokenRepository } from "./test-fakes.ts";
import { assertAuthPosture, isLoopbackHost, TokenAuth } from "./token-auth.ts";

function setup() {
  const tokens = new FakeApiTokenRepository();
  const auth = new TokenAuth(tokens, fakeIds("tok"), fakeClock("2026-01-01T00:00:00.000Z"));
  return { auth, tokens };
}

test("create returns a plaintext token once and stores only its SHA-256 hash", async () => {
  const { auth, tokens } = setup();

  const { id, token } = await auth.create("u1");

  expect(id).toBe("tok-1");
  expect(token).toMatch(/^june_[A-Za-z0-9_-]{43}$/);
  expect(tokens.stored).toHaveLength(1);
  expect(tokens.stored[0]?.tokenHash).toBe(await sha256Hex(token));
  expect(JSON.stringify(tokens.stored)).not.toContain(token);
});

test("with no token the API is open, and the first token flips it to token mode", async () => {
  const { auth } = setup();

  const before = await auth.mode();
  await auth.create("u1");
  const after = await auth.mode();

  expect([before, after]).toEqual(["open", "token"]);
});

test("authenticate accepts a valid bearer token and returns its user", async () => {
  const { auth } = setup();
  const { token } = await auth.create("u1");

  expect(await auth.authenticate(`Bearer ${token}`)).toEqual({ ok: true, userId: "u1" });
});

test("authenticate rejects a missing, malformed, unknown or revoked token", async () => {
  const { auth } = setup();
  const { id, token } = await auth.create("u1");
  await auth.revoke(id);

  const results = await Promise.all([
    auth.authenticate(undefined),
    auth.authenticate("Basic abc"),
    auth.authenticate("Bearer nope"),
    auth.authenticate(`Bearer ${token}`),
  ]);

  expect(results.every((r) => !r.ok)).toBe(true);
});

test("revoke reports whether a token was revoked", async () => {
  const { auth } = setup();
  const { id } = await auth.create("u1");

  expect(await auth.revoke(id)).toBe(true);
  expect(await auth.revoke(id)).toBe(false);
});

test("isLoopbackHost accepts loopback addresses only", () => {
  expect(["127.0.0.1", "127.0.0.5", "::1", "localhost"].every(isLoopbackHost)).toBe(true);
  expect(["0.0.0.0", "::", "192.168.1.5", "example.com"].some(isLoopbackHost)).toBe(false);
});

test("startup refuses a non-loopback HOST with no token and names HOST", async () => {
  const { auth } = setup();

  const error = await assertAuthPosture(auth, "0.0.0.0").catch((e: unknown) => e);

  expect(error).toBeInstanceOf(ConfigError);
  expect((error as ConfigError).variables).toEqual(["HOST"]);
});

test("startup allows a non-loopback HOST once a token exists, and loopback with none is open", async () => {
  const { auth } = setup();
  expect(await assertAuthPosture(auth, "127.0.0.1")).toBe("open");

  await auth.create("u1");

  expect(await assertAuthPosture(auth, "0.0.0.0")).toBe("token");
});
