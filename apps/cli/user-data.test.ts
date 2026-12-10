import { expect, test } from "bun:test";

import { runUserDataCommand, type UserDataCommandDeps } from "./user-data.ts";

function setup(overrides: Partial<UserDataCommandDeps> = {}) {
  const out: string[] = [];
  const files = new Map<string, string>();
  const calls: string[] = [];
  const deps: UserDataCommandDeps = {
    userId: "me",
    print: (text) => out.push(text),
    writeFile: async (path, text) => void files.set(path, text),
    exportData: async () => (calls.push("export"), '{"userId":"me"}'),
    deleteData: async (userId) => (
      calls.push(`delete ${userId}`),
      { counts: { memories: 2, conversations: 5 }, auditRowsTombstoned: 7 }
    ),
    ...overrides,
  };
  return { deps, out, files, calls };
}

test("june export prints the JSON to stdout", async () => {
  const { deps, out } = setup();

  expect(await runUserDataCommand("export", [], deps)).toBe(0);
  expect(out.join("")).toBe('{"userId":"me"}\n');
});

test("june export --out writes the file instead and says where", async () => {
  const { deps, out, files } = setup();

  expect(await runUserDataCommand("export", ["--out", "mine.json"], deps)).toBe(0);
  expect(files.get("mine.json")).toBe('{"userId":"me"}\n');
  expect(out.join("")).toContain("mine.json");
});

test("june delete without --yes refuses and calls nothing", async () => {
  const { deps, out, calls } = setup();

  expect(await runUserDataCommand("delete", [], deps)).toBe(1);
  expect(calls).toEqual([]);
  expect(out.join("")).toContain("--yes");
});

test("june delete --yes sends the user id as the confirmation and prints per-source counts", async () => {
  const { deps, out, calls } = setup();

  expect(await runUserDataCommand("delete", ["--yes"], deps)).toBe(0);
  expect(calls).toEqual(["delete me"]);
  expect(out.join("")).toContain("memories: 2");
  expect(out.join("")).toContain("conversations: 5");
  expect(out.join("")).toContain("7 audit rows");
});

test("an API failure prints its message and exits non-zero", async () => {
  const { deps, out } = setup({
    exportData: async () => Promise.reject(new Error("Cannot reach http://x")),
  });

  expect(await runUserDataCommand("export", [], deps)).toBe(1);
  expect(out.join("")).toContain("Cannot reach http://x");
});
