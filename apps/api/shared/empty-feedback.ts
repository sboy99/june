import type { FeedbackDeps } from "../feedback";

/** Records nothing and finds no Turn; for tests that do not exercise `/feedback`. */
export const noFeedback: FeedbackDeps["feedback"] = {
  record: async () => ({ ok: false, reason: "not_found" }),
};
