import type { MemoryKind } from "@june/contracts/memory";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { keyValue } from "../../api/key-value.ts";
import { queryKeys, useJuneClient } from "../../api/react.ts";

export interface Lesson {
  readonly key: string;
  readonly value: string;
  readonly kind: MemoryKind;
}

/** Teaches June `key: value`, editing the Memory that already has the key. */
export function useTeach() {
  const client = useJuneClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ key, value, kind }: Lesson) => {
      const input = { kind, content: `${key}: ${value}` };
      const memories = await client.memory.list();
      const known = memories.find((memory) => keyValue(memory.content).key.toLowerCase() === key);
      if (known) await client.memory.update(known.id, input);
      else await client.memory.create(input);
      return `${known ? "Updated" : "Remembered"} ${key}.`;
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.memory.all }),
  });
}
