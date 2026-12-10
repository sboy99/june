import type { ISkillRepository, ISkillStore } from "@june/core";

export interface ForgetSkillsDeps {
  readonly skills: Pick<ISkillRepository, "deleteByUser">;
  readonly store: Pick<ISkillStore, "removeUser">;
}

/** The Skill part of a full forget: the user's rows and their directory, and only that user's. Returns the Skills removed. */
export async function forgetSkills(
  { skills, store }: ForgetSkillsDeps,
  userId: string,
): Promise<number> {
  const removed = await skills.deleteByUser(userId);
  await store.removeUser(userId);
  return removed;
}
