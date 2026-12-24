import type { SessionId } from "@june/contracts/ids";
import { useQueryClient } from "@tanstack/react-query";
import { queryKeys, useJuneClient } from "../../api/react.ts";
import { useThreadStore } from "./store.ts";
import { useThreads } from "./use-threads.ts";

export type ThreadActions = {
  /** Starts a thread and opens it. Rejects with a `JuneError`. */
  readonly create: () => Promise<SessionId>;
  /** Closes a thread's tab and answers with its undo; `null` for the last tab, which stays. */
  readonly close: (id: SessionId) => (() => void) | null;
  /** Names a thread in this browser only: the server has no rename. */
  readonly rename: (id: SessionId, title: string) => void;
};

export function useThreadActions(): ThreadActions {
  const client = useJuneClient();
  const queryClient = useQueryClient();
  const { open } = useThreads();
  const rename = useThreadStore((state) => state.rename);

  const create = async () => {
    const { sessionId } = await client.threads.create();
    // Listed before it is opened, so no other tab stands in for it meanwhile.
    await queryClient.invalidateQueries({ queryKey: queryKeys.threads.all });
    useThreadStore.getState().activate(sessionId);
    return sessionId;
  };

  const close = (id: SessionId) => {
    const at = open.findIndex((thread) => thread.id === id);
    if (at === -1 || open.length === 1) return null;
    const { activeId, activate, closeTab, reopenTab } = useThreadStore.getState();
    const shown = open.some((thread) => thread.id === activeId) ? activeId : open[0]?.id;
    const beside = open[at - 1] ?? open[at + 1];
    const wasShown = shown === id;
    if (wasShown && beside) activate(beside.id);
    closeTab(id);
    // Activating reopens the tab too.
    return () => (wasShown ? activate(id) : reopenTab(id));
  };

  return { create, close, rename };
}
