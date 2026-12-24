import type { Memory } from "@june/contracts/memory";
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { queryKeys, useJuneClient } from "../../api/react.ts";
import { useDraftStore } from "./drafts.ts";

const newestFirst = (a: Memory, b: Memory) => b.createdAt.localeCompare(a.createdAt);

/** Attaches the newest memory the thread's draft does not have yet. */
export function useAttachMemory(threadId: string | undefined) {
  const client = useJuneClient();
  const queryClient = useQueryClient();
  // Why nothing was attached, and to which thread's draft.
  const [problem, setProblem] = useState<{ threadId: string; text: string }>();

  const attach = async (id: string) => {
    setProblem(undefined);
    let memories: readonly Memory[];
    try {
      memories = await queryClient.fetchQuery({
        queryKey: queryKeys.memory.list(),
        queryFn: () => client.memory.list(),
      });
    } catch {
      setProblem({ threadId: id, text: "Memory didn't load." });
      return;
    }
    // Read after the wait, so that asking twice attaches two.
    const { chips, setChips } = useDraftStore.getState();
    const attached = chips[id] ?? [];
    const taken = new Set(attached.map(({ memoryId }) => memoryId));
    const next = memories.toSorted(newestFirst).find(({ id }) => !taken.has(id));
    if (next) setChips(id, [...attached, { memoryId: next.id, content: next.content }]);
    else setProblem({ threadId: id, text: "Nothing left to attach." });
  };

  return {
    attach: (id: string) => void attach(id),
    problem: problem && problem.threadId === threadId ? problem.text : undefined,
  };
}
