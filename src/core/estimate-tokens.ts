const CHARS_PER_TOKEN = 4;

/** The one place the chars/4 rule lives. Core declares no classes, so this is a function. */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / CHARS_PER_TOKEN);
}

/** The longest prefix of `text` that `estimateTokens` counts as at most `tokens`. */
export function truncateToTokens(text: string, tokens: number): string {
  return text.slice(0, Math.max(0, Math.floor(tokens)) * CHARS_PER_TOKEN);
}
