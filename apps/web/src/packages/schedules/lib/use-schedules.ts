import type { ScheduleId } from "@june/contracts/ids";
import type { Run, Schedule } from "@june/contracts/schedules";
import type { Thread } from "@june/contracts/threads";
import { useQuery } from "@tanstack/react-query";
import type { JuneClient } from "../../api/client.ts";
import { queryKeys, useJuneClient } from "../../api/react.ts";

/** How long after a run is due to read its next one, and the soonest to ask again. */
const AFTER_DUE_MS = 1000;

/** The longest between reads of a run that stays overdue. */
const OVERDUE_MAX_MS = 60_000;

/** How many Runs the log holds. */
const RUNS_SHOWN = 40;

/** How many of the newest threads a target is looked for in: the largest page there is. */
const THREADS_READ = 100;

/**
 * Milliseconds until the list is out of date: the first active Schedule is due. One still overdue
 * when read (the worker is stopped) is asked for again after as long as it has been overdue, so the
 * gap doubles up to a minute. Counted from `readAt`, so that a render does not move the time.
 */
function untilDue(schedules: readonly Schedule[], readAt: number): number | false {
  const reads = schedules
    .filter((schedule) => schedule.status === "active")
    .map((schedule) => {
      const due = Date.parse(schedule.nextRunAt);
      if (due > readAt) return due + AFTER_DUE_MS;
      return readAt + Math.min(Math.max(readAt - due, AFTER_DUE_MS), OVERDUE_MAX_MS);
    });
  return reads.length > 0 ? Math.max(Math.min(...reads) - Date.now(), AFTER_DUE_MS) : false;
}

/** Every Schedule, read again once one is due. `job_changed` invalidates it too. */
export function useSchedules() {
  const client = useJuneClient();
  return useQuery({
    queryKey: queryKeys.schedules.list(),
    queryFn: () => client.schedules.list(),
    refetchInterval: ({ state }) =>
      untilDue(state.data ?? [], Math.max(state.dataUpdatedAt, state.errorUpdatedAt)),
  });
}

/** Reads the newest Run of a Schedule: null when it has none. */
export function lastRunQuery(client: JuneClient, scheduleId: ScheduleId) {
  const query = { scheduleId, limit: 1 };
  return {
    queryKey: queryKeys.jobRuns.list(query),
    queryFn: async () => (await client.jobRuns.list(query))[0] ?? null,
  };
}

/** The newest Run of a Schedule: null when it has none, undefined while it is read. */
export function useLastRun(scheduleId: ScheduleId) {
  const client = useJuneClient();
  return useQuery(lastRunQuery(client, scheduleId)).data;
}

/** The latest Runs, newest first, of one status or of all. */
export function useRuns(status: Run["status"] | undefined) {
  const client = useJuneClient();
  const query = { limit: RUNS_SHOWN, ...(status ? { status } : {}) };
  return useQuery({
    queryKey: queryKeys.jobRuns.list(query),
    queryFn: () => client.jobRuns.list(query),
  });
}

/** The threads a Schedule can post in, the newest first. */
export function useThreadList(): readonly Thread[] {
  const client = useJuneClient();
  const query = { limit: THREADS_READ };
  const { data } = useQuery({
    queryKey: queryKeys.threads.list(query),
    queryFn: () => client.threads.list(query),
  });
  return data?.items ?? [];
}

/** What to call the thread a Schedule posts in. */
export function useThreadTitle(): (sessionId: Schedule["sessionId"]) => string {
  const threads = useThreadList();
  return (sessionId) => {
    if (!sessionId) return "no thread";
    return threads.find((thread) => thread.id === sessionId)?.title ?? "another thread";
  };
}
