import type { ForgetLearningDeps } from "@june/affect";
import type { IMemoryAdmin } from "@june/core";

/** A viewer that sees no Memories and forgets nothing; for tests that do not exercise `/memories`. */
export const emptyMemoryAdmin: IMemoryAdmin = {
  list: async () => [],
  forget: async () => {},
  forgetAll: async () => 0,
};

/** Learning state that forgets nothing; for tests that do not exercise a full forget. */
export const noLearning: ForgetLearningDeps = {
  feedback: { deleteByUser: async () => 0 },
  affect: { delete: async () => false },
};
