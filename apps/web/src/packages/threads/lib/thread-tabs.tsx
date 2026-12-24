import { Tabs, Toast } from "../../ui/index.ts";
import { useBusyStore } from "./busy-store.ts";
import { useActiveThread } from "./use-active-thread.ts";
import { useCloseToast } from "./use-close-toast.ts";
import { useNewRoute } from "./use-new-route.ts";
import { useThreadActions } from "./use-thread-actions.ts";
import { stateOf, useThreads } from "./use-threads.ts";

type ThreadTabsProps = {
  /** Called when the user picks or starts a thread here. */
  readonly onOpen?: () => void;
};

/** The open threads as tabs, with close, undo and new. */
export function ThreadTabs({ onOpen }: ThreadTabsProps) {
  const { open } = useThreads();
  const { thread, setActive } = useActiveThread();
  const { close } = useThreadActions();
  const newRoute = useNewRoute(onOpen);
  const closeToast = useCloseToast();
  const busyIds = useBusyStore((state) => state.busyIds);

  const tabOf = (value: string) => open.find(({ id }) => id === value);
  const pick = (value: string) => {
    const picked = tabOf(value);
    if (!picked) return;
    setActive(picked.id);
    onOpen?.();
  };
  const shut = (value: string) => {
    const shutting = tabOf(value);
    if (!shutting) return;
    const undo = close(shutting.id);
    if (undo) closeToast.add({ title: shutting.title, undo });
    else closeToast.refuse();
  };

  return (
    <>
      <Tabs
        label="Routes"
        value={thread?.id ?? ""}
        onValueChange={pick}
        onClose={shut}
        add={{ label: "New route", onAdd: newRoute.start }}
        tabs={open.map((each) => ({
          value: each.id,
          label: each.title,
          // What June is doing now says more than how the thread's last job went.
          state: busyIds.includes(each.id) ? "busy" : stateOf(each),
        }))}
      />
      <Toast {...closeToast.props} />
      <Toast {...newRoute.failure} />
    </>
  );
}
