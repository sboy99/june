/** Output cap (characters) when the caller passes none; matches `JUNE_TOOL_OUTPUT_MAX_BYTES`. */
export const DEFAULT_SHELL_OUTPUT_MAX_CHARS = 8192;

/** Cuts text at `maxChars` and says so, so the model knows the rest is missing. */
export function capOutput(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  return `${text.slice(0, maxChars)}\n[output truncated: ${text.length - maxChars} more characters not shown]`;
}
