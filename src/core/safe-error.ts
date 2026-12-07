export const MAX_ERROR_TEXT_LENGTH = 200;

/**
 * A bounded, safe description of a thrown value for spans and `jobs.last_error`:
 * the error's name plus a truncated message. Non-Error values are never echoed.
 */
export function safeErrorText(error: unknown): string {
  if (!(error instanceof Error)) return "UnknownError";
  return `${error.name}: ${error.message}`.slice(0, MAX_ERROR_TEXT_LENGTH);
}
