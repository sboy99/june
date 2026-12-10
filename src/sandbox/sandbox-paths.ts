import { posix } from "node:path";

import { WORK_DIR } from "@june/core";

/** Resolves a sandbox path the way the container would: relative paths start at /work. */
export function resolveSandboxPath(path: string): string {
  return posix.resolve(WORK_DIR, path);
}
