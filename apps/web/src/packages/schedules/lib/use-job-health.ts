import type { ScheduleId } from "@june/contracts/ids";
import type { Run, Schedule } from "@june/contracts/schedules";
import { useQueries } from "@tanstack/react-query";
import { useJuneClient } from "../../api/react.ts";
import { lastRunQuery, useSchedules } from "./use-schedules.ts";

export type JobHealth = {
  readonly id: ScheduleId;
  readonly name: string;
  readonly health: "run" | "ok" | "fail" | "wait" | "off";
};

// A denied Run did its work, so it is not a failure.
const healthAfter = {
  running: "run",
  succeeded: "ok",
  denied: "ok",
  failed: "fail",
} as const satisfies Record<Run["status"], JobHealth["health"]>;

/** `last` is null when the Schedule has never run. */
function healthOf({ status }: Schedule, last: Run | null): JobHealth["health"] {
  if (status === "paused") return "off";
  return last ? healthAfter[last.status] : "wait";
}

/** How each Schedule is doing. One whose Runs are not read yet is left out. */
export function useJobHealth(): readonly JobHealth[] | undefined {
  const client = useJuneClient();
  const { data: schedules } = useSchedules();
  const lastRuns = useQueries({
    queries: (schedules ?? []).map(({ id }) => lastRunQuery(client, id)),
  });
  return schedules?.flatMap((schedule, index) => {
    const last = lastRuns[index]?.data;
    if (last === undefined) return [];
    return [{ id: schedule.id, name: schedule.name, health: healthOf(schedule, last) }];
  });
}
