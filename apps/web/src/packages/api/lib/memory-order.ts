import type { Memory } from "@june/contracts/memory";

/** The order `JuneClient.memory.list` promises: importance first, then newest. */
export const byImportance = (memories: readonly Memory[]): Memory[] =>
  memories.toSorted(
    (a, b) => b.importance - a.importance || Date.parse(b.createdAt) - Date.parse(a.createdAt),
  );
