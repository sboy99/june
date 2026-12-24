import { useQuery } from "@tanstack/react-query";
import { queryKeys, useJuneClient } from "../../api/react.ts";
import { useIsForgotten } from "./forgets.ts";

/**
 * Every live memory, less those being forgotten: a row goes at once, and comes back on Undo, without
 * waiting for the list. `memory_changed` invalidates it, through `useLiveSync`.
 */
export function useMemories() {
  const client = useJuneClient();
  const isForgotten = useIsForgotten();
  return useQuery({
    queryKey: queryKeys.memory.list(),
    queryFn: () => client.memory.list(),
    select: (memories) => memories.filter((memory) => !isForgotten(memory.id)),
  });
}
