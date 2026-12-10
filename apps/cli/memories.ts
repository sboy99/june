import type { MemoryItem } from "./client.ts";

const SHORT_ID_LENGTH = 8;
const DATE_LENGTH = 10;

const shortId = (id: string): string => id.slice(0, SHORT_ID_LENGTH);
const day = (iso: string): string => iso.slice(0, DATE_LENGTH);

/** Numbered list: `1. [shortid] kind importance content (created, expires)`. */
export function formatMemories(memories: readonly MemoryItem[]): string {
  if (memories.length === 0) return "No memories.\n";
  return (
    memories
      .map((m, i) => {
        const dates = m.expiresAt
          ? `${day(m.createdAt)}, expires ${day(m.expiresAt)}`
          : day(m.createdAt);
        return `${i + 1}. [${shortId(m.id)}] ${m.kind} ${m.importance} ${m.content} (${dates})`;
      })
      .join("\n") + "\n"
  );
}

/** Maps what the person typed (a short id, or any unique prefix, or the full id) to a full id. */
export function resolveMemoryId(
  memories: readonly MemoryItem[],
  typed: string,
): string | { readonly error: string } {
  const matches = memories.filter((m) => m.id.startsWith(typed));
  const [only] = matches;
  if (only && matches.length === 1) return only.id;
  if (matches.length > 1)
    return { error: `More than one memory starts with ${typed}. Use more characters.` };
  return { error: `No memory with id ${typed}.` };
}
