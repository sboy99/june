import { posix } from "node:path";

import { WORK_DIR } from "@june/core";

/** The path under `/work`, or null when it would leave it. */
export function workPath(path: string): string | null {
  const resolved = posix.resolve(WORK_DIR, path);
  return resolved.startsWith(`${WORK_DIR}/`) ? resolved : null;
}
