import type { Memory, MemoryKind } from "@june/contracts/memory";
import { keyValue } from "../../api/key-value.ts";

export type KindFilter = MemoryKind | "all";

/** The memories of `kind` whose content, or key and value as shown, hold `query`. */
export function matching(memories: readonly Memory[], kind: KindFilter, query: string): Memory[] {
  const wanted = query.trim().toLowerCase();
  return memories.filter((memory) => {
    if (kind !== "all" && memory.kind !== kind) return false;
    const { key, value } = keyValue(memory.content);
    return [memory.content, `${key} ${value}`].some((text) => text.toLowerCase().includes(wanted));
  });
}
