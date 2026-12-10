import { safeErrorText } from "@june/core";

/** A failed optional block: told through `warn`, and the Turn goes on without it. */
export function without(
  warn: ((message: string) => void) | undefined,
  block: string,
  error: unknown,
): null {
  warn?.(`context.${block} failed: ${safeErrorText(error)}`);
  return null;
}
