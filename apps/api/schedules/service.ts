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

/** The Schedules viewer's use cases over the configured user's Schedules. */
export class SchedulesService {
  public constructor(private readonly deps: SchedulesDeps) {}

  /** Schedules of the configured user, oldest first. */
  public async list(): Promise<readonly ScheduleView[]> {
    return (await this.deps.schedules.listByUser(this.deps.userId)).map(toView);
  }

  /** An unknown id and another user's id are the same domain result. */
  public async delete(id: string): Promise<"deleted" | "not_found"> {
    return (await this.deps.schedules.delete(this.deps.userId, id)) ? "deleted" : "not_found";
  }

  /**
   * Pauses or resumes one Schedule and returns it as it is now. Resume moves the next fire time to
   * the first one after now, so a long pause neither fires at once nor logs a missed run.
   */
  public async setStatus(id: string, status: ScheduleStatus): Promise<ScheduleView | "not_found"> {
    const { schedules, userId, clock } = this.deps;
    let nextRunAt: string | undefined;
    if (status === "active") {
      const current = await schedules.findById(userId, id);
      if (!current) return "not_found";
      const next = nextFireAfter(current.cron, current.timezone, clock.now().getTime());
      if (next !== null) nextRunAt = isoAt(next);
    }
    if (!(await schedules.setStatus(userId, id, status, nextRunAt))) return "not_found";
    const updated = await schedules.findById(userId, id);
    return updated ? toView(updated) : "not_found";
  }
}
