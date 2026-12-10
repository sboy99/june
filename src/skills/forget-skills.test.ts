import { expect, test } from "bun:test";

import { forgetSkills } from "./forget-skills.ts";

test("a full forget removes the user's Skill rows and directory, and reports how many Skills", async () => {
  const deletedRows: string[] = [];
  const removedDirs: string[] = [];
  const skills = { deleteByUser: async (userId: string) => (deletedRows.push(userId), 2) };
  const store = { removeUser: async (userId: string) => void removedDirs.push(userId) };

  expect(await forgetSkills({ skills, store }, "local")).toBe(2);

  expect(deletedRows).toEqual(["local"]);
  expect(removedDirs).toEqual(["local"]);
});
