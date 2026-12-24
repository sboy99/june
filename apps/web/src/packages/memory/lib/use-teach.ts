import type { MemoryKind } from "@june/contracts/memory";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { keyValue } from "../../api/key-value.ts";
import { queryKeys, useJuneClient } from "../../api/react.ts";
import { useForget } from "./forgets.ts";

export interface TeachInput {
  readonly key: string;
  readonly value: string;
  readonly kind: MemoryKind;
}

/** What June is sent, and so what the form checks. */
export const contentOf = (key: string, value: string) => `${key}: ${value}`;

/**
 * Teaches June `key: value`, superseding the Memory that already has the key. One that is being
 * forgotten is deleted first, so that its Undo cannot bring back a second Memory with the key.
 */
export function useTeach() {
  const client = useJuneClient();
  const queryClient = useQueryClient();
  const { settle } = useForget();
  return useMutation({
    mutationFn: async ({ key, value, kind }: TeachInput) => {
      const input = { kind, content: contentOf(key, value) };
      await settle(key);
      const memories = await client.memory.list();
      const known = memories.find((memory) => keyValue(memory.content).key.toLowerCase() === key);
      if (known) await client.memory.supersede(known.id, input);
      else await client.memory.create(input);
      return `${known ? "Superseded" : "Remembered"} ${key}.`;
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.memory.all }),
  });
}
