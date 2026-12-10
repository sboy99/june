import { afterEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { WorkspaceSource } from "./workspace-source.ts";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function setup() {
  const root = mkdtempSync(join(tmpdir(), "june-workspaces-"));
  roots.push(root);
  for (const [user, session, file] of [
    ["me", "s1", "notes.txt"],
    ["me", "s2", "sub/data.csv"],
    ["you", "s3", "keep.txt"],
  ] as const) {
    mkdirSync(join(root, user, session, ...file.split("/").slice(0, -1)), { recursive: true });
    writeFileSync(join(root, user, session, file), "x");
  }
  return { root, source: new WorkspaceSource(root) };
}

test("export lists the user's workspace files as relative paths, never contents", async () => {
  const { source } = setup();

  expect(await source.export("me")).toEqual({
    workspace_files: ["s1/notes.txt", "s2/sub/data.csv"],
  });
  expect(await source.export("nobody")).toEqual({ workspace_files: [] });
});

test("delete removes every Session workspace of the user and no one else's", async () => {
  const { root, source } = setup();

  expect(await source.delete("me")).toBe(1);

  expect(existsSync(join(root, "me"))).toBe(false);
  expect(existsSync(join(root, "you", "s3", "keep.txt"))).toBe(true);
  await expect(source.delete("../you")).rejects.toThrow(/invalid/);
});
