import {
  MAX_ACTIVE_SCHEDULES,
  SCHEDULE_LIMIT_MESSAGE,
  SCHEDULE_PRIVATE_MESSAGE,
  type ScheduleCreateRequest,
  scheduleName,
  type scheduleSchema,
  type ScheduleUpdateRequest,
} from "@june/contracts/schedules";
import {
  type IClock,
  type IIdGenerator,
  type IJobStore,
  type IScheduleRepository,
  isoAt,
  RUN_JOB,
  type RunPayload,
  type Schedule,
  type ScheduleChanges,
} from "@june/core";
import type { Check } from "@june/guard";
import { nextFireAfter, RUN_MAX_ATTEMPTS } from "@june/scheduler";
import { type SessionManager, SessionNotFound } from "@june/session";
import { DEFAULT_TIMEZONE, planCron } from "@june/tools";
import type { z } from "zod";

export interface SchedulesDeps {
  readonly schedules: IScheduleRepository;
  /** The single configured user (`JUNE_USER_ID`). */
  readonly userId: string;
  /** Every next fire time is computed from here. */
  readonly clock: IClock;
  readonly ids: IIdGenerator;
  /** Checks a chosen thread is the user's, and opens one when none is chosen. */
  readonly sessions: Pick<SessionManager, "get" | "create">;
  /** Where "run now" queues the worker's Run Job. */
  readonly jobs: Pick<IJobStore, "insert">;
  /** Finds what a Schedule may not carry: secrets and personal details, as Memory refuses them. */
  readonly scheduleTextCheck: Pick<Check, "check">;
}

/** What the viewer shows for one Schedule. */
export type ScheduleView = Readonly<z.input<typeof scheduleSchema>>;

export interface Refusal {
  readonly refused: "invalid" | "unknown_session";
  /** For the user. */
  readonly reason: string;
}

const PRIVATE_REFUSAL = invalid(SCHEDULE_PRIVATE_MESSAGE);
const UNKNOWN_SESSION: Refusal = { refused: "unknown_session", reason: "session not found" };

function invalid(reason: string): Refusal {
  return { refused: "invalid", reason };
}

const toView = ({
  id,
  name,
  originSessionId,
  cron,
  timezone,
  prompt,
  status,
  nextRunAt,
  createdAt,
}: Schedule): ScheduleView => ({
  id,
  name,
  sessionId: originSessionId,
  cron,
  timezone,
  prompt,
  status,
  nextRunAt,
  createdAt,
});

/** The Schedules viewer's use cases over the configured user's Schedules. */
export class SchedulesService {
  constructor(private readonly deps: SchedulesDeps) {}

  /** Schedules of the configured user, oldest first. */
  public async list(): Promise<readonly ScheduleView[]> {
    return (await this.deps.schedules.listByUser(this.deps.userId)).map(toView);
  }

  /** Stores an active Schedule under the same limits as the `cronjob` tool. */
  public async create(request: ScheduleCreateRequest): Promise<ScheduleView | Refusal> {
    const { schedules, userId, clock, ids, sessions } = this.deps;
    const { cron, timezone = DEFAULT_TIMEZONE, sessionId, prompt, name } = request;
    if (this.isPrivate(prompt) || this.isPrivate(name ?? "")) return PRIVATE_REFUSAL;
    const now = clock.now().getTime();
    const plan = planCron(cron, timezone, now, nextFireAfter);
    if (!plan.ok) return invalid(plan.error);
    if (sessionId !== undefined && !(await this.ownsSession(sessionId))) return UNKNOWN_SESSION;
    // Checked before a thread is opened, so a refusal leaves none behind.
    if (await this.atLimit()) return invalid(SCHEDULE_LIMIT_MESSAGE);
    const schedule: Schedule = {
      id: ids.next(),
      userId,
      name: name ?? scheduleName(prompt),
      cron,
      timezone,
      prompt,
      originSessionId: sessionId ?? (await sessions.create(userId, "api")).id,
      status: "active",
      nextRunAt: plan.nextRunAt,
      createdAt: isoAt(now),
    };
    if (!(await schedules.insertIfUnderLimit(schedule, MAX_ACTIVE_SCHEDULES))) {
      return invalid(SCHEDULE_LIMIT_MESSAGE);
    }
    return toView(schedule);
  }

  /** An unknown id and another user's id are the same domain result. */
  public async delete(id: string): Promise<"deleted" | "not_found"> {
    return (await this.deps.schedules.delete(this.deps.userId, id)) ? "deleted" : "not_found";
  }

  /**
   * Changes the fields named. A new cron or timezone, and a resume, move the next fire time to the
   * first one after now, so a long pause neither fires at once nor logs a missed run.
   */
  public async update(
    id: string,
    request: ScheduleUpdateRequest,
  ): Promise<ScheduleView | Refusal | "not_found"> {
    const { schedules, userId } = this.deps;
    const current = await schedules.findById(userId, id);
    if (!current) return "not_found";
    const changes = await this.changesFor(current, request);
    if ("refused" in changes) return changes;
    const result = await schedules.update(userId, id, changes, MAX_ACTIVE_SCHEDULES);
    if (result === "not_found") return "not_found";
    if (result === "at_limit") return invalid(SCHEDULE_LIMIT_MESSAGE);
    const updated = await schedules.findById(userId, id);
    return updated ? toView(updated) : "not_found";
  }

  /** Queues one Run for the worker, paused or not. The next fire time stays where it is. */
  public async runNow(id: string): Promise<"queued" | "not_found"> {
    const { schedules, userId, clock, ids, jobs } = this.deps;
    if (!(await schedules.findById(userId, id))) return "not_found";
    const now = clock.now().getTime();
    const manualId = ids.next();
    const payload: RunPayload = { userId, scheduleId: id, fireTime: isoAt(now), manualId };
    await jobs.insert({
      id: `${RUN_JOB}:${id}:manual:${manualId}`,
      kind: RUN_JOB,
      payload: JSON.stringify(payload),
      maxAttempts: RUN_MAX_ATTEMPTS,
      runAt: now,
      now,
    });
    return "queued";
  }

  private async changesFor(
    current: Schedule,
    request: ScheduleUpdateRequest,
  ): Promise<ScheduleChanges | Refusal> {
    const { sessionId, status, prompt, name } = request;
    // Only what changes is checked: a stored Schedule can always be renamed or re-timed.
    const brings = (next: string | undefined, stored: string) =>
      next !== undefined && next.trim() !== stored.trim() && this.isPrivate(next);
    if (brings(prompt, current.prompt) || brings(name, current.name)) return PRIVATE_REFUSAL;
    const cron = request.cron ?? current.cron;
    const timezone = request.timezone ?? current.timezone;
    const retimed = cron !== current.cron || timezone !== current.timezone;
    const resumed = status === "active" && current.status !== "active";
    let nextRunAt: string | undefined;
    if (retimed || resumed) {
      const plan = planCron(cron, timezone, this.deps.clock.now().getTime(), nextFireAfter);
      if (!plan.ok) return invalid(plan.error);
      nextRunAt = plan.nextRunAt;
    }
    if (sessionId !== undefined && !(await this.ownsSession(sessionId))) return UNKNOWN_SESSION;
    return {
      ...(retimed ? { cron, timezone } : {}),
      ...(name === undefined ? {} : { name }),
      ...(prompt === undefined ? {} : { prompt }),
      ...(sessionId === undefined ? {} : { originSessionId: sessionId }),
      ...(status === undefined ? {} : { status }),
      ...(nextRunAt === undefined ? {} : { nextRunAt }),
    };
  }

  private isPrivate(text: string): boolean {
    return this.deps.scheduleTextCheck.check(text).action !== "pass";
  }

  private async atLimit(): Promise<boolean> {
    const all = await this.deps.schedules.listByUser(this.deps.userId);
    return all.filter((s) => s.status === "active").length >= MAX_ACTIVE_SCHEDULES;
  }

  private async ownsSession(sessionId: string): Promise<boolean> {
    try {
      await this.deps.sessions.get(this.deps.userId, sessionId);
      return true;
    } catch (error) {
      if (error instanceof SessionNotFound) return false;
      throw error;
    }
  }
}
