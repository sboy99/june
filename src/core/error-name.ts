/** What a span or a stored row keeps of an error: its name only, as messages can hold secrets. */
export const errorName = (error: unknown): string =>
  error instanceof Error ? error.name : "UnknownError";
