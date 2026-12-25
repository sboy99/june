import type { Memory } from "@june/contracts/memory";
import { useQueryClient } from "@tanstack/react-query";
import { queryKeys, useForgets } from "../../api/react.ts";

/** Forgets a Memory, undoably, and reads the list again as the forget begins and ends. */
export function useForget() {
  const forgets = useForgets();
  const queryClient = useQueryClient();
  const refresh = () => void queryClient.invalidateQueries({ queryKey: queryKeys.memory.all });
  return (memory: Memory) => {
    void forgets.forget(memory).finally(refresh);
    refresh();
  };
}
