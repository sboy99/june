import type { Memory } from "@june/contracts/memory";

const newer = (a: Memory, b: Memory) => Date.parse(b.createdAt) - Date.parse(a.createdAt);

export const newest = (memories: readonly Memory[], count: number): Memory[] =>
  memories.toSorted(newer).slice(0, count);
