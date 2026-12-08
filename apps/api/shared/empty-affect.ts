import type { AffectDeps } from "../affect/index.ts";

/** Has no Affect and resets nothing; for tests that do not exercise `/affect`. */
export const noAffect: AffectDeps["affect"] = {
  current: async () => null,
  reset: async () => false,
};
