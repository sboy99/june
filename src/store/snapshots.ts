import { copyFileSync, existsSync, readdirSync } from "node:fs";
import { join } from "node:path";

import { SNAPSHOT_PREFIX, SNAPSHOT_SUFFIX } from "./migration-runner.ts";

/** The newest snapshot in `dir`, or undefined when there is none. Names sort in migration order. */
export function latestSnapshot(dir: string): string | undefined {
  if (!existsSync(dir)) return undefined;
  const names = readdirSync(dir)
    .filter((name) => name.startsWith(SNAPSHOT_PREFIX) && name.endsWith(SNAPSHOT_SUFFIX))
    .sort();
  const newest = names.at(-1);
  return newest === undefined ? undefined : join(dir, newest);
}

/** Copies a snapshot to `target`. Never overwrites: move the broken database away first. */
export function restoreSnapshot(snapshot: string, target: string): void {
  if (existsSync(target))
    throw new Error(`Cannot restore: ${target} already exists. Move it away first.`);
  copyFileSync(snapshot, target);
}
