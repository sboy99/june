import type { SessionId } from "@june/contracts/ids";
import type { Thread } from "@june/contracts/threads";
import { useEffect } from "react";
import { useThreadStore } from "./store.ts";
import { useThreads } from "./use-threads.ts";

export type ActiveThread = {
  /** Undefined until the list has loaded, and when there is no thread at all. */
  readonly thread: Thread | undefined;
  /** The thread list is not in yet. */
  readonly loading: boolean;
  /** The thread list did not load; `retry` asks for it again. */
  readonly failed: boolean;
  readonly retry: () => void;
  /** Also reopens the thread's tab if it was closed. */
  readonly setActive: (id: SessionId) => void;
};

export function useActiveThread(): ActiveThread {
  const { open, loaded, failed, retry } = useThreads();
  const activeId = useThreadStore((state) => state.activeId);
  const setActive = useThreadStore((state) => state.activate);
  // The saved thread may not be in the list: the first tab stands in, and the saved id is kept.
  const thread = open.find(({ id }) => id === activeId) ?? open[0];
  const first = open[0]?.id;
  useEffect(() => {
    // Nothing saved yet: saved now, so that new activity elsewhere does not move the user.
    if (activeId === null && first) setActive(first);
  }, [activeId, first, setActive]);
  return { thread, loading: !loaded && !failed, failed, retry, setActive };
}
