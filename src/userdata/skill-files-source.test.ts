import { afterEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { SkillFilesSource } from "./skill-files-source.ts";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function setup() {
  const root = mkdtempSync(join(tmpdir(), "june-skillfiles-"));
  roots.push(root);
  for (const user of ["me", "you"]) {
    mkdirSync(join(root, user, "tidy"), { recursive: true });
    writeFileSync(join(root, user, "tidy", "SKILL.md"), `skill of ${user}`);
  }
  const source = new SkillFilesSource({
    skillsDir: root,
    skills: { listByUser: async (userId) => (userId === "me" ? [{ name: "tidy" }] : []) as never },
    files: { read: async (userId, name) => ({ "SKILL.md": `${name} of ${userId}` }) },
  });
  return { root, source };
}

test("export holds each Skill's files at the newest commit", async () => {
  const { source } = setup();

  expect(await source.export("me")).toEqual({
    skill_files: { tidy: { "SKILL.md": "tidy of me" } },
  });
});

test("delete removes the user's directory and no one else's, and a second delete is a no-op", async () => {
  const { root, source } = setup();

  expect(await source.delete("me")).toBe(1);
  expect(await source.delete("me")).toBe(0);

  expect(existsSync(join(root, "me"))).toBe(false);
  expect(existsSync(join(root, "you", "tidy", "SKILL.md"))).toBe(true);
});

test("a user id that could leave the skills directory is refused", async () => {
  const { source } = setup();

  await expect(source.delete("../escape")).rejects.toThrow(/invalid/);
  await expect(source.delete("")).rejects.toThrow(/invalid/);
});
