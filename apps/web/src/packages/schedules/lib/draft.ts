import type { Schedule } from "@june/contracts/schedules";
import { browserZone } from "./when.ts";

/** What the form holds. */
export interface Draft {
  readonly name: string;
  readonly prompt: string;
  readonly cron: string;
  /** The thread picked; absent until one is, and the default stands. */
  readonly sessionId?: string;
}

/** What opens the form: a Schedule to edit, or a message to schedule, or neither. */
export interface FormSource {
  readonly schedule?: Schedule;
  readonly prompt?: string;
}

const NEW_CRON = "*/15 * * * *";
/** A message scheduled from Chat runs once a day until told otherwise. */
const PREFILL_CRON = "0 7 * * *";

export function draftOf({ schedule, prompt }: FormSource): Draft {
  if (schedule) return { name: schedule.name, prompt: schedule.prompt, cron: schedule.cron };
  return { name: "", prompt: prompt ?? "", cron: prompt === undefined ? NEW_CRON : PREFILL_CRON };
}

/** A new cron is written on this browser's clock; an untouched one keeps the zone it was read in. */
export function zoneOf(cron: string, schedule: Schedule | undefined): string {
  return schedule && schedule.cron === cron.trim() ? schedule.timezone : browserZone();
}
