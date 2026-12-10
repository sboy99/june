import { expect, test } from "bun:test";

import { SoulProvider } from "./soul-provider.ts";

test("loads the soul text once through the injected reader", async () => {
  let reads = 0;
  const soul = await SoulProvider.load("SOUL.md", async () => {
    reads += 1;
    return "Be direct.\n";
  });

  expect(soul.text).toBe("Be direct.");
  expect(soul.text).toBe("Be direct.");
  expect(reads).toBe(1);
});

test("fails fast naming the file when the soul is empty", async () => {
  const load = SoulProvider.load("SOUL.md", async () => "  \n");

  await expect(load).rejects.toThrow("Soul file is empty: SOUL.md");
});

test("fails fast naming the file when the soul cannot be read", async () => {
  const load = SoulProvider.load("missing.md", async () => {
    throw new Error("ENOENT");
  });

  await expect(load).rejects.toThrow("Soul file could not be read: missing.md");
});
