import type { SkillsDeps } from "../skills/index.ts";

/** No Skills, no files and a queue that takes nothing; for tests that do not exercise `/skills` or a full forget. */
export const emptySkills: Pick<SkillsDeps, "skills" | "skillFiles" | "jobs"> = {
  skills: { find: async () => null, listByUser: async () => [], listVersions: async () => [] },
  skillFiles: { read: async () => null },
  jobs: {
    insert: async (job) => ({
      ...job,
      status: "pending",
      attempts: 0,
      leaseUntil: null,
      lastError: null,
    }),
    claimNext: async () => null,
    markDone: async () => {},
    markFailed: async () => {},
    get: async () => null,
    releaseLeases: async () => {},
  },
};
