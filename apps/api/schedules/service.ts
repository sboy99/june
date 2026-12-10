import {
  type IClock,
  type IScheduleRepository,
  isoAt,
  type Schedule,
  type ScheduleStatus,
} from "@june/core";
import { nextFireAfter } from "@june/scheduler";

export interface SchedulesDeps {
  readonly schedules: IScheduleRepository;
  /** The single configured user (`JUNE_USER_ID`). */
  readonly userId: string;
  /** Resume computes the next fire time from here. */
  readonly clock: IClock;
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

const toView = ({
  id,
  cron,
  timezone,
  prompt,
  status,
  nextRunAt,
  createdAt,
}: Schedule): ScheduleView => ({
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
export async function deleteSchedule(
  deps: SchedulesDeps,
  id: string,
): Promise<"deleted" | "not_found"> {
  return (await deps.schedules.delete(deps.userId, id)) ? "deleted" : "not_found";
}

/**
 * Pauses or resumes one Schedule and returns it as it is now. Resume moves the next fire time to
 * the first one after now, so a long pause neither fires at once nor logs a missed run.
 */
export async function setScheduleStatus(
  deps: SchedulesDeps,
  id: string,
  status: ScheduleStatus,
): Promise<ScheduleView | "not_found"> {
  let nextRunAt: string | undefined;
  if (status === "active") {
    const current = await deps.schedules.findById(deps.userId, id);
    if (!current) return "not_found";
    const next = nextFireAfter(current.cron, current.timezone, deps.clock.now().getTime());
    if (next !== null) nextRunAt = isoAt(next);
  }
  if (!(await deps.schedules.setStatus(deps.userId, id, status, nextRunAt))) return "not_found";
  const updated = await deps.schedules.findById(deps.userId, id);
  return updated ? toView(updated) : "not_found";
}
