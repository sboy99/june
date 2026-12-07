const CHARS_PER_TOKEN = 4;

/** The chars/4 rule, used only when the server reports no usage. */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / CHARS_PER_TOKEN);
}
