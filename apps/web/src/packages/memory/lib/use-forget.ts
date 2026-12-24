import type { Memory } from "@june/contracts/memory";
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { keyValue } from "../../api/key-value.ts";
import { queryKeys, useJuneClient } from "../../api/react.ts";

type Pending = { readonly id: Memory["id"]; readonly name: string; readonly undo: () => void };

const nameOf = ({ content }: Memory) => keyValue(content).key || content;

/**
 * Forgetting, with an Undo for each forget still waiting out its window. The toast offers the
 * newest; one leaves as its delete goes out.
 */
export function useForget() {
  const client = useJuneClient();
  const queryClient = useQueryClient();
  const [pending, setPending] = useState<readonly Pending[]>([]);
  const [problem, setProblem] = useState<string>();

  const refresh = () => void queryClient.invalidateQueries({ queryKey: queryKeys.memory.all });
  const drop = (id: Memory["id"]) => setPending((all) => all.filter((entry) => entry.id !== id));

  const forget = (memory: Memory) => {
    const { id } = memory;
    const name = nameOf(memory);
    const controller = new AbortController();
    const done = client.memory.forget(id, { signal: controller.signal });
    const undo = () => {
      controller.abort();
      drop(id);
      refresh();
    };
    setProblem(undefined);
    setPending((all) => [...all, { id, name, undo }]);
    refresh();
    done
      .catch(() => setProblem(`June didn't forget ${name}. Try again.`))
      .finally(() => {
        drop(id);
        refresh();
      });
  };

  const last = pending.at(-1);
  return {
    forget,
    problem,
    toast: {
      open: last !== undefined,
      toastId: last?.id ?? "",
      message: last ? `Forgot ${last.name}.` : "",
      // Dismissing the toast gives up its Undos. One closed by its own Undo is no longer the last.
      onOpenChange: (open: boolean) => {
        if (!open) setPending((all) => (all.at(-1)?.id === last?.id ? [] : all));
      },
      ...(last ? { onUndo: last.undo } : {}),
    },
  };
}
