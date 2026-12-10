import { afterEach, expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { JuneDb } from "@june/store";

import { createSkills } from "./skills.ts";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

test("the worker's Skills commit a Version, index it, and a full forget removes rows and directory", async () => {
  const dir = mkdtempSync(join(tmpdir(), "june-worker-skills-"));
  dirs.push(dir);
  const db = JuneDb.open(join(dir, "j.db"));
  try {
    const skills = createSkills(db, join(dir, "skills"));
    const sha = await skills.store.commitVersion("local", "report", { "SKILL.md": "1. go" });
    await skills.repository.save({
      userId: "local",
      name: "report",
      status: "draft",
      activeVersion: null,
      createdAt: "t",
      updatedAt: "t",
    });
    await skills.repository.addVersion({
      userId: "local",
      skillName: "report",
      version: 1,
      gitSha: sha,
      toolCeiling: [],
      evalScore: null,
      replay: null,
      createdAt: "t",
    });

    expect(await skills.forget("local")).toBe(1);

    expect(await skills.repository.listByUser("local")).toEqual([]);
    expect(existsSync(join(dir, "skills", "local"))).toBe(false);
  } finally {
    db.close();
  }
});
