import { useQuery } from "@tanstack/react-query";
import { queryKeys, useJuneClient } from "../../api/react.ts";

/** Every live memory. `memory_changed` invalidates it, through `useLiveSync`. */
export function useMemories() {
  const client = useJuneClient();
  return useQuery({ queryKey: queryKeys.memory.list(), queryFn: () => client.memory.list() });
}
