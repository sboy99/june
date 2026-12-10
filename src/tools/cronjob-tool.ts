import { isoAt, isUnattended } from "@june/core";
import type {
  Envelope,
  IClock,
  IIdGenerator,
  IScheduleRepository,
  Schedule,
  ToolRisk,
} from "@june/core";
import { z } from "zod";

import { BaseTool } from "./base-tool.ts";
import { ToolError } from "./tool-error.ts";
import { TOOLSET } from "./toolsets.ts";

export const MAX_ACTIVE_SCHEDULES = 20;
export const MIN_INTERVAL_MINUTES = 15;
const MIN_INTERVAL_MS = MIN_INTERVAL_MINUTES * 60_000;
/** Consecutive fires inspected for a too-short gap; uneven crons (`0,10 * * * *`) show it within a few. */
const GAPS_CHECKED = 60;
const DEFAULT_TIMEZONE = "UTC";

const schema = z.object({
  action: z.enum(["create", "list", "delete"]),
  cron: z
    .string()
    .min(1)
    .optional()
    .describe("create: 5-field cron expression (minute hour day month weekday)."),
  timezone: z
    .string()
    .min(1)
    .optional()
    .describe(`create: IANA timezone the cron is read in. Default ${DEFAULT_TIMEZONE}.`),
  prompt: z
    .string()
    .min(1)
    .optional()
    .describe("create: the instruction june follows at each fire."),
  id: z.string().min(1).optional().describe("delete: the Schedule id from list."),
});
type CronjobArgs = z.infer<typeof schema>;

export interface CronjobDeps {
  readonly schedules: IScheduleRepository;
  /** `nextFireAfter` from `src/scheduler`; injected because a module imports only core. Null when invalid. */
  readonly nextFireAfter: (cron: string, timezone: string, afterMs: number) => number | null;
  /** Gate 1 redaction of text (`redactSecretsAndPii` from `src/guard`), applied to the stored prompt. */
  readonly redact: (text: string) => string;
  readonly clock: IClock;
  readonly ids: IIdGenerator;
}

function isValidTimezone(timezone: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: timezone });
    return true;
  } catch {
    return false;
  }
}

/**
 * Creates, lists and deletes the user's Schedules. High risk, so `ask` for the user Principal; an
 * Unattended Principal is refused here as well as by its Policy. The prompt is redacted before it
 * is stored. Every failure is a failed result with a clear reason, never a throw.
 */
export class CronjobTool extends BaseTool<CronjobArgs> {
  readonly name = "cronjob";
  readonly description =
    "Schedule a recurring follow-up. action=create (cron, timezone, prompt) stores a Schedule; list shows yours; delete (id) removes one. Max 20 active, at least 15 minutes apart.";
  readonly risk: ToolRisk = "high";
  readonly toolset = TOOLSET.background;
  protected readonly schema = schema;

  constructor(private readonly deps: CronjobDeps) {
    super();
  }

  protected async run(args: CronjobArgs, envelope: Envelope): Promise<string> {
    if (isUnattended(envelope.principal))
      throw new ToolError("cronjob is not available to an unattended run.");
    if (args.action === "list") return this.list(envelope);
    if (args.action === "delete") return this.remove(args, envelope);
    return this.create(args, envelope);
  }

  private async create(
    { cron, timezone = DEFAULT_TIMEZONE, prompt }: CronjobArgs,
    envelope: Envelope,
  ): Promise<string> {
    if (cron === undefined || prompt === undefined)
      throw new ToolError("create needs cron and prompt.");
    if (!isValidTimezone(timezone))
      throw new ToolError(`Invalid timezone "${timezone}": use an IANA name such as Europe/Paris.`);
    const now = this.deps.clock.now().getTime();
    const next = this.deps.nextFireAfter(cron, timezone, now);
    if (next === null)
      throw new ToolError(
        `Invalid cron expression "${cron}": use 5 fields, minute hour day month weekday.`,
      );
    this.checkInterval(next, cron, timezone);
    const schedule: Schedule = {
      id: this.deps.ids.next(),
      userId: envelope.userId,
      cron,
      timezone,
      prompt: this.deps.redact(prompt),
      originSessionId: envelope.sessionId,
      status: "active",
      nextRunAt: isoAt(next),
      createdAt: isoAt(now),
    };
    if (!(await this.deps.schedules.insertIfUnderLimit(schedule, MAX_ACTIVE_SCHEDULES))) {
      throw new ToolError(
        `Schedule limit reached: ${MAX_ACTIVE_SCHEDULES} active Schedules. Delete one first.`,
      );
    }
    return `Created Schedule ${schedule.id} (${cron} ${timezone}); next run ${schedule.nextRunAt}.`;
  }

  private checkInterval(first: number, cron: string, timezone: string): void {
    let previous = first;
    for (let i = 0; i < GAPS_CHECKED; i++) {
      const next = this.deps.nextFireAfter(cron, timezone, previous);
      if (next === null) return;
      if (next - previous < MIN_INTERVAL_MS) {
        throw new ToolError(
          `Too frequent: Schedules must be at least ${MIN_INTERVAL_MINUTES} minutes apart.`,
        );
      }
      previous = next;
    }
  }

  private async list(envelope: Envelope): Promise<string> {
    const schedules = await this.deps.schedules.listByUser(envelope.userId);
    if (schedules.length === 0) return "No Schedules.";
    return schedules
      .map(
        (s) =>
          `${s.id} | ${s.cron} ${s.timezone} | ${s.status} | next ${s.nextRunAt} | ${s.prompt}`,
      )
      .join("\n");
  }

  private async remove({ id }: CronjobArgs, envelope: Envelope): Promise<string> {
    if (id === undefined) throw new ToolError("delete needs id.");
    if (!(await this.deps.schedules.delete(envelope.userId, id)))
      throw new ToolError(`No Schedule with id ${id}.`);
    return `Deleted Schedule ${id}.`;
  }
}
