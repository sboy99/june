import { posix } from "node:path";

import { type ISandbox, WORK_DIR } from "@june/core";

import { ToolError } from "./tool-error.ts";

export { WORK_DIR };

const isInsideWork = (path: string): boolean =>
  path === WORK_DIR || path.startsWith(`${WORK_DIR}/`);

/**
 * Resolves a model-supplied path to an absolute path inside `/work`, or throws a `ToolError`.
 * Lexical `..` is refused without touching the Sandbox; symlinks are refused after one `realPath`
 * call and before any read. This is the second layer: the container is the boundary.
 */
export async function resolveWorkPath(sandbox: ISandbox, path: string): Promise<string> {
  const lexical = posix.resolve(WORK_DIR, path);
  if (!isInsideWork(lexical)) throw new ToolError(`Path is outside ${WORK_DIR}: ${path}`);
  const real = await sandbox.realPath(lexical);
  if (!isInsideWork(real)) throw new ToolError(`Path is outside ${WORK_DIR}: ${path}`);
  return lexical;
}
