import type { IScheduleRepository, Schedule, ScheduleStatus } from "@june/core";

export interface SchedulesDeps {
  readonly schedules: IScheduleRepository;
  /** The single configured user (`JUNE_USER_ID`). */
  readonly userId: string;
}

/** What the viewer shows for one Schedule. */
export interface ScheduleView {
  readonly id: string;
  readonly cron: string;
  readonly timezone: string;
  readonly prompt: string;
  readonly status: ScheduleStatus;
  readonly nextRunAt: string;
  readonly createdAt: string;
}

const toView = ({ id, cron, timezone, prompt, status, nextRunAt, createdAt }: Schedule): ScheduleView => ({
  id,
  cron,
  timezone,
  prompt,
  status,
  nextRunAt,
  createdAt,
});

/** Schedules of the configured user, oldest first. */
export async function listSchedules(deps: SchedulesDeps): Promise<readonly ScheduleView[]> {
  return (await deps.schedules.listByUser(deps.userId)).map(toView);
}

/** An unknown id and another user's id are the same domain result. */
export async function deleteSchedule(deps: SchedulesDeps, id: string): Promise<"deleted" | "not_found"> {
  return (await deps.schedules.delete(deps.userId, id)) ? "deleted" : "not_found";
}

/** Pauses or resumes one Schedule and returns it as it is now. */
export async function setScheduleStatus(
  deps: SchedulesDeps,
  id: string,
  status: ScheduleStatus,
): Promise<ScheduleView | "not_found"> {
  if (!(await deps.schedules.setStatus(deps.userId, id, status))) return "not_found";
  const updated = await deps.schedules.findById(deps.userId, id);
  return updated ? toView(updated) : "not_found";
}
