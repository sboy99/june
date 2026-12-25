import { useQuery } from "@tanstack/react-query";
import { withoutHidden } from "../../api/deferred.ts";
import { queryKeys, useForgetsState, useJuneClient } from "../../api/react.ts";

/**
 * Every live memory, less those being forgotten: a row goes at once, and comes back on Undo, without
 * waiting for the list. `memory_changed` invalidates it, through `useLiveSync`.
 */
export function useMemories() {
  const client = useJuneClient();
  const { hidden } = useForgetsState();
  return useQuery({
    queryKey: queryKeys.memory.list(),
    queryFn: () => client.memory.list(),
    select: (memories) => withoutHidden(memories, hidden),
  });
}
