import { existsSync } from "node:fs";
import { readdir, rm } from "node:fs/promises";
import { join } from "node:path";

const SEGMENT = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

/** `<root>/<userId>`, refusing a user id that could name anything outside `root`. */
function userDirectory(root: string, userId: string): string {
  if (!SEGMENT.test(userId) || userId.includes(".."))
    throw new Error("invalid user id for a user directory");
  return join(root, userId);
}

/** Removes `<root>/<userId>` recursively. Returns 1 when it existed, else 0. */
export async function removeUserDirectory(root: string, userId: string): Promise<number> {
  const dir = userDirectory(root, userId);
  if (!existsSync(dir)) return 0;
  await rm(dir, { recursive: true, force: true });
  return 1;
}

/** Every file under `<root>/<userId>` as a path relative to it, sorted. Empty when the directory is absent. */
export async function listUserFiles(root: string, userId: string): Promise<string[]> {
  const dir = userDirectory(root, userId);
  if (!existsSync(dir)) return [];
  const entries = await readdir(dir, { recursive: true, withFileTypes: true });
  return entries
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name).slice(dir.length + 1))
    .sort();
}
