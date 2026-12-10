import { afterEach, expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { GitSkillStore } from "./git-skill-store.ts";

const dirs: string[] = [];

function newStore(): { store: GitSkillStore; root: string } {
  const dir = mkdtempSync(join(tmpdir(), "june-skillgit-"));
  dirs.push(dir);
  const root = join(dir, "skills");
  return { store: new GitSkillStore(root), root };
}

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const git = async (root: string, ...args: string[]): Promise<string> => {
  const proc = Bun.spawn(["git", "-C", root, ...args], { stdout: "pipe", stderr: "pipe" });
  const out = await new Response(proc.stdout).text();
  await proc.exited;
  return out.trim();
};

const v1 = { "SKILL.md": "---\nname: report\n---\n1. one\n", "tests/a.json": "{}" };
const v2 = { "SKILL.md": "---\nname: report\n---\n1. one\n2. two\n" };

test("the first commit runs git init on the skills root and writes the files under user and name", async () => {
  const { store, root } = newStore();

  const sha = await store.commitVersion("local", "report", v1);

  expect(sha).toMatch(/^[0-9a-f]{40}$/);
  expect(existsSync(join(root, ".git"))).toBe(true);
  expect(await Bun.file(join(root, "local", "report", "SKILL.md")).text()).toBe(v1["SKILL.md"]);
  expect(await git(root, "rev-parse", "HEAD")).toBe(sha);
});

test("each Version is one commit and a replaced Version drops the files it no longer has", async () => {
  const { store, root } = newStore();
  const first = await store.commitVersion("local", "report", v1);
  const second = await store.commitVersion("local", "report", v2);

  expect(second).not.toBe(first);
  expect(await git(root, "rev-list", "--count", "HEAD")).toBe("2");
  expect(await store.read("local", "report")).toEqual(v2);
  expect(await store.read("local", "report", first)).toEqual(v1);
});

test("committing identical content still makes a new commit", async () => {
  const { store } = newStore();
  const first = await store.commitVersion("local", "report", v1);

  expect(await store.commitVersion("local", "report", v1)).not.toBe(first);
});

test("a rollback adds a new commit with the older content and keeps history", async () => {
  const { store, root } = newStore();
  const first = await store.commitVersion("local", "report", v1);
  const second = await store.commitVersion("local", "report", v2);

  const third = await store.rollback("local", "report", first);

  expect(await store.read("local", "report")).toEqual(v1);
  expect(await git(root, "rev-list", "--count", "HEAD")).toBe("3");
  expect(await git(root, "rev-list", "--parents", "-n", "1", "HEAD")).toBe(`${third} ${second}`);
  expect(await store.read("local", "report", second)).toEqual(v2);
});

test("a Skill and its sibling of the same name for another user do not touch", async () => {
  const { store } = newStore();
  await store.commitVersion("local", "report", v1);
  await store.commitVersion("other", "report", v2);

  expect(await store.read("local", "report")).toEqual(v1);
  expect(await store.read("other", "report")).toEqual(v2);
  expect(await store.read("local", "missing")).toBeNull();
});

test("a full forget removes the user's directory and no one else's", async () => {
  const { store, root } = newStore();
  await store.commitVersion("local", "report", v1);
  await store.commitVersion("local", "other-skill", v2);
  await store.commitVersion("other", "report", v2);

  await store.removeUser("local");

  expect(existsSync(join(root, "local"))).toBe(false);
  expect(await store.read("local", "report")).toBeNull();
  expect(await store.read("other", "report")).toEqual(v2);
  expect(await git(root, "status", "--porcelain")).toBe("");
});

test("forgetting a user with no directory is a no-op", async () => {
  const { store } = newStore();

  await expect(store.removeUser("nobody")).resolves.toBeUndefined();
});

test("a user, name or file path that could leave its directory is refused", async () => {
  const { store } = newStore();

  await expect(store.commitVersion("../evil", "report", v1)).rejects.toThrow();
  await expect(store.commitVersion("local", "../report", v1)).rejects.toThrow();
  await expect(store.commitVersion("local", "report", { "../x": "a" })).rejects.toThrow();
  await expect(store.commitVersion("local", "report", { "/etc/x": "a" })).rejects.toThrow();
  await expect(store.commitVersion("local", "report", { ".git/config": "a" })).rejects.toThrow();
  await expect(store.rollback("local", "report", "--help")).rejects.toThrow();
  await expect(store.removeUser("..")).rejects.toThrow();
});

test("concurrent commits all land", async () => {
  const { store, root } = newStore();

  await Promise.all(
    [1, 2, 3, 4].map((n) => store.commitVersion("local", `s${n}`, { "SKILL.md": `v${n}` })),
  );

  expect(await git(root, "rev-list", "--count", "HEAD")).toBe("4");
});
