/** June keeps only `content`: what stands before its first colon reads as the key. */
export function keyValue(content: string): { readonly key: string; readonly value: string } {
  const colon = content.indexOf(":");
  if (colon < 0) return { key: "", value: content };
  return { key: content.slice(0, colon).trim(), value: content.slice(colon + 1).trim() };
}
