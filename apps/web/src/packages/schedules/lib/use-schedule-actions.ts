import type { Schedule } from "@june/contracts/schedules";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { queryKeys, useJuneClient } from "../../api/react.ts";

/** Pausing, resuming and deleting one Schedule, and why the last of them did not work. */
export function useScheduleActions({ id }: Schedule) {
  const client = useJuneClient();
  const queryClient = useQueryClient();
  const onSuccess = () => queryClient.invalidateQueries({ queryKey: queryKeys.schedules.all });
  const setStatus = useMutation({
    mutationFn: (status: Schedule["status"]) => client.schedules.update(id, { status }),
    onSuccess,
  });
  const remove = useMutation({ mutationFn: () => client.schedules.delete(id), onSuccess });
  return {
    setActive: (active: boolean) => {
      remove.reset();
      setStatus.mutate(active ? "active" : "paused");
    },
    remove: () => {
      setStatus.reset();
      remove.mutate();
    },
    error: setStatus.error ?? remove.error,
  };
}
