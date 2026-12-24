import { countdown } from "./countdown.ts";
import { useSecond } from "./tick.ts";
import { useSchedules } from "./use-schedules.ts";

export type NextRun = {
  readonly name: string;
  /** How long until it runs, as the Schedules view writes it. */
  readonly countdown: string;
};

/** The active Schedule that runs first; undefined when none is active or they are not read yet. */
export function useNextRun(): NextRun | undefined {
  const { data: schedules = [] } = useSchedules();
  const now = useSecond();
  // ISO times in UTC sort as text.
  const [next] = schedules
    .filter((schedule) => schedule.status === "active")
    .toSorted((a, b) => a.nextRunAt.localeCompare(b.nextRunAt));
  if (!next) return undefined;
  return { name: next.name, countdown: countdown(Date.parse(next.nextRunAt) - now) };
}
