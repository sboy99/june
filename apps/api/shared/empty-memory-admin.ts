import type { ForgetLearningDeps } from "@june/affect";
import type { IGuard, IMemoryAdmin, IMemoryWriter } from "@june/core";

/** A viewer that sees no Memories and forgets nothing; for tests that do not exercise `/memories`. */
export const emptyMemoryAdmin: IMemoryAdmin = {
  list: async () => [],
  forget: async () => {},
  forgetAll: async () => 0,
};

/** A write path that stores nothing; for tests that do not write Memories. */
export const noMemoryWrites: { readonly writer: IMemoryWriter; readonly gate3: IGuard } = {
  writer: { apply: async () => [] },
  gate3: { check: async () => ({ action: "allow" }) },
};

/** Learning state that forgets nothing; for tests that do not exercise a full forget. */
export const noLearning: ForgetLearningDeps = {
  feedback: { deleteByUser: async () => 0 },
  affect: { delete: async () => false },
};
