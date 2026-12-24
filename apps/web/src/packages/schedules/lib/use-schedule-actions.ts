import type { Schedule } from "@june/contracts/schedules";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { queryKeys, useJuneClient } from "../../api/react.ts";

/** Running, pausing, resuming and deleting one Schedule, and why the last of them did not work. */
export function useScheduleActions({ id }: Schedule) {
  const client = useJuneClient();
  const queryClient = useQueryClient();
  const onSuccess = () => queryClient.invalidateQueries({ queryKey: queryKeys.schedules.all });
  const setStatus = useMutation({
    mutationFn: (status: Schedule["status"]) => client.schedules.update(id, { status }),
    onSuccess,
  });
  const remove = useMutation({ mutationFn: () => client.schedules.delete(id), onSuccess });
  const run = useMutation({
    mutationFn: () => client.schedules.runNow(id),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.jobRuns.all }),
  });
  return {
    runNow: () => {
      setStatus.reset();
      remove.reset();
      run.mutate();
    },
    starting: run.isPending,
    setActive: (active: boolean) => {
      remove.reset();
      run.reset();
      setStatus.mutate(active ? "active" : "paused");
    },
    remove: () => {
      setStatus.reset();
      run.reset();
      remove.mutate();
    },
    error: setStatus.error ?? remove.error ?? run.error,
  };
}
