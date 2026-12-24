import type { Memory } from "@june/contracts/memory";

const newer = (a: Memory, b: Memory) => Date.parse(b.createdAt) - Date.parse(a.createdAt);

export const byImportance = (memories: readonly Memory[]): Memory[] =>
  memories.toSorted((a, b) => b.importance - a.importance || newer(a, b));

export const newest = (memories: readonly Memory[], count: number): Memory[] =>
  memories.toSorted(newer).slice(0, count);
