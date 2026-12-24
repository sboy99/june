import { useState } from "react";
import { Tabs, Toast } from "../../ui/index.ts";
import { useActiveThread } from "./use-active-thread.ts";
import { useNewRoute } from "./use-new-route.ts";
import { useThreadActions } from "./use-thread-actions.ts";
import { stateOf, useThreads } from "./use-threads.ts";

type Notice = {
  readonly id: number;
  readonly open: boolean;
  readonly message: string;
  readonly undo?: () => void;
};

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
  const [notice, setNotice] = useState<Notice>({ id: 0, open: false, message: "" });

  const pick = (value: string) => {
    const picked = open.find(({ id }) => id === value);
    if (!picked) return;
    setActive(picked.id);
    onOpen?.();
  };
  const say = (message: string, undo?: () => void) =>
    setNotice(({ id }) => ({ id: id + 1, open: true, message, undo }));
  const shut = (value: string) => {
    const shutting = open.find(({ id }) => id === value);
    if (!shutting) return;
    const undo = close(shutting.id);
    if (undo) say(`Closed ${shutting.title}.`, undo);
    else say("Last route stays open.");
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
          state: stateOf(each),
        }))}
      />
      <Toast
        open={notice.open}
        toastId={notice.id}
        message={notice.message}
        onOpenChange={(shown) => setNotice((last) => ({ ...last, open: shown }))}
        onUndo={
          notice.undo
            ? () => {
                notice.undo?.();
                setNotice((last) => ({ ...last, open: false }));
              }
            : undefined
        }
      />
      <Toast {...newRoute.failure} />
    </>
  );
}
