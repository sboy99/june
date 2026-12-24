import type { SessionId } from "@june/contracts/ids";
import type { Schedule } from "@june/contracts/schedules";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { queryKeys, useJuneClient } from "../../api/react.ts";
import type { Draft } from "./draft.ts";
import { zoneOf } from "./draft.ts";

/** Creates the Schedule in the draft, or writes it over the one being edited. */
export function useSaveSchedule(schedule: Schedule | undefined) {
  const client = useJuneClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ name, prompt, cron, sessionId }: Draft) => {
      const fields = {
        name: name.trim(),
        prompt: prompt.trim(),
        cron: cron.trim(),
        timezone: zoneOf(cron, schedule),
        // The picker holds an id June gave it, or nothing.
        ...(sessionId ? { sessionId: sessionId as SessionId } : {}),
      };
      return schedule
        ? client.schedules.update(schedule.id, fields)
        : client.schedules.create(fields);
    },
    // A Schedule saved without a thread has had one opened for it.
    onSuccess: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.schedules.all }),
        queryClient.invalidateQueries({ queryKey: queryKeys.threads.all }),
      ]),
  });
}
