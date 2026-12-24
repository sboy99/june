import { useState } from "react";
import { useToast } from "./use-toast.ts";

type Closed = { readonly title: string; readonly undo: () => void };

const closedMessage = ({ title }: Closed) => `Closed ${title}.`;

/**
 * The toast for closing tabs. Every close made while it is up keeps its Undo: Undo takes the
 * newest back, then offers the one before.
 */
export function useCloseToast() {
  const toast = useToast();
  const [closed, setClosed] = useState<readonly Closed[]>([]);
  // Once the toast has gone, so have its Undos.
  const pending = toast.props.open ? closed : [];
  const last = pending.at(-1);

  const add = (next: Closed) => {
    setClosed([...pending, next]);
    toast.show(closedMessage(next));
  };
  const refuse = () => {
    setClosed(pending);
    toast.show("Last route stays open.");
  };
  const undoLast = (newest: Closed) => {
    newest.undo();
    const rest = pending.slice(0, -1);
    setClosed(rest);
    const before = rest.at(-1);
    if (before) toast.show(closedMessage(before));
    else toast.hide();
  };

  return {
    add,
    refuse,
    props: { ...toast.props, ...(last ? { onUndo: () => undoLast(last) } : {}) },
  };
}
