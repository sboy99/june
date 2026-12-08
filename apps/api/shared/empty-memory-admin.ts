import type { IMemoryAdmin } from "@june/core";

/** A viewer that sees no Memories and forgets nothing; for tests that do not exercise `/memories`. */
export const emptyMemoryAdmin: IMemoryAdmin = {
  list: async () => [],
  forget: async () => {},
};
