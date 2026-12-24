import type { Run, Schedule } from "@june/contracts/schedules";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { queryKeys, useJuneClient } from "../../api/react.ts";
import { lastRunQuery } from "./use-schedules.ts";

/** How long a Run asked for may take to show before another can be asked for. */
const RUN_SHOWS_WITHIN_MS = 30_000;

/**
 * Asks for one Run and holds until it shows. The server answers before its worker has made the Run,
 * so the request alone does not say when a second click would queue a second one.
 */
function useRunNow({ id }: Schedule, last: Run | null | undefined) {
  const client = useJuneClient();
  const queryClient = useQueryClient();
  const run = useMutation({
    mutationFn: async () => {
      const before = await queryClient.ensureQueryData(lastRunQuery(client, id));
      await client.schedules.runNow(id);
      return before?.id ?? null;
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.jobRuns.all }),
  });
  const { isSuccess, reset } = run;
  useEffect(() => {
    if (!isSuccess) return;
    const timer = setTimeout(reset, RUN_SHOWS_WITHIN_MS);
    return () => clearTimeout(timer);
  }, [isSuccess, reset]);
  const unseen = isSuccess && (last?.id ?? null) === run.data;
  return {
    start: () => run.mutate(),
    running: run.isPending || unseen || last?.status === "running",
    error: run.error,
    /** Drops the last failure; a Run still awaited stays awaited. */
    forget: () => {
      if (run.isError) reset();
    },
  };
}

/** Running, pausing, resuming and deleting one Schedule, and why the last of them did not work. */
export function useScheduleActions(schedule: Schedule, last: Run | null | undefined) {
  const { id } = schedule;
  const client = useJuneClient();
  const queryClient = useQueryClient();
  const onSuccess = () => queryClient.invalidateQueries({ queryKey: queryKeys.schedules.all });
  const setStatus = useMutation({
    mutationFn: (status: Schedule["status"]) => client.schedules.update(id, { status }),
    onSuccess,
  });
  const remove = useMutation({ mutationFn: () => client.schedules.delete(id), onSuccess });
  const run = useRunNow(schedule, last);
  return {
    runNow: () => {
      setStatus.reset();
      remove.reset();
      run.start();
    },
    running: run.running,
    setActive: (active: boolean) => {
      remove.reset();
      run.forget();
      setStatus.mutate(active ? "active" : "paused");
    },
    remove: () => {
      setStatus.reset();
      run.forget();
      remove.mutate();
    },
    error: setStatus.error ?? remove.error ?? run.error,
  };
}

export type ScheduleActions = ReturnType<typeof useScheduleActions>;
