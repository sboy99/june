/**
 * June keeps only `content`: what stands before the first colon followed by whitespace reads as the
 * key. A colon inside a time or an address splits nothing.
 */
export function keyValue(content: string): { readonly key: string; readonly value: string } {
  const split = /:\s/.exec(content);
  if (!split) return { key: "", value: content };
  return {
    key: content.slice(0, split.index).trim(),
    value: content.slice(split.index + 1).trim(),
  };
}
