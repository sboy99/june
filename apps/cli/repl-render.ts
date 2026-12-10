import { ApiError, ApiUnreachable } from "./errors.ts";

/** Dim, on its own line, so the reply that follows starts clean. */
export const DIM_THINKING = "\x1b[2mthinking…\x1b[0m\n";

const MAX_ARGS_SHOWN = 60;
const MAX_FAILURE_SHOWN = 200;

/** What the person sees when a command throws. */
export function describeError(error: unknown): string {
  if (error instanceof ApiUnreachable)
    return `Cannot reach the June API at ${error.url}. Is it running?`;
  if (error instanceof ApiError) return error.message;
  return "Something went wrong.";
}

/** A failed tool's output on one short line, so the person can see why it failed. */
export function failureSummary(output: string): string {
  const text = output.replace(/\s+/g, " ").trim();
  return text.length <= MAX_FAILURE_SHOWN ? text : `${text.slice(0, MAX_FAILURE_SHOWN)}...`;
}

/** Redacted args on one short line. */
export function argsSummary(args: Record<string, unknown>): string {
  const text = JSON.stringify(args);
  return text.length <= MAX_ARGS_SHOWN ? text : `${text.slice(0, MAX_ARGS_SHOWN)}...`;
}
