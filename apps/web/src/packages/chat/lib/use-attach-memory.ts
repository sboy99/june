import type { SessionId } from "@june/contracts/ids";
import type { Memory } from "@june/contracts/memory";
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { queryKeys, useJuneClient } from "../../api/react.ts";
import { useDraftStore } from "./drafts.ts";

const newestFirst = (a: Memory, b: Memory) => b.createdAt.localeCompare(a.createdAt);

/** Attaches the newest memory the thread's draft does not have yet. */
export function useAttachMemory(threadId: SessionId | undefined) {
  const client = useJuneClient();
  const queryClient = useQueryClient();
  // Why nothing was attached, and to which thread's draft.
  const [problem, setProblem] = useState<{ threadId: SessionId; text: string }>();

  const attach = async (id: SessionId) => {
    setProblem(undefined);
    let memories: readonly Memory[];
    try {
      memories = await queryClient.fetchQuery({
        queryKey: queryKeys.memory.list(),
        queryFn: () => client.memory.list(),
      });
    } catch {
      setProblem({ threadId: id, text: "Memory didn't load. Attach it again to retry." });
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
    attach: (id: SessionId) => void attach(id),
    problem: problem && problem.threadId === threadId ? problem.text : undefined,
  };
}
