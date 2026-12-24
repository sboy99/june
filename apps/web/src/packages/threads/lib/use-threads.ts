import { MAX_PAGE_SIZE, type Thread } from "@june/contracts/threads";
import { useQuery } from "@tanstack/react-query";
import type { JuneClient } from "../../api/client.ts";
import { queryKeys, useJuneClient } from "../../api/react.ts";
import { useThreadStore } from "./store.ts";

const NONE: readonly Thread[] = [];

/** Every page of the list: a tab, or the saved thread, may be on any of them. */
async function listAll(client: JuneClient, cursor?: string): Promise<readonly Thread[]> {
  const query = { limit: MAX_PAGE_SIZE, ...(cursor === undefined ? {} : { cursor }) };
  const { items, nextCursor } = await client.threads.list(query);
  return nextCursor === null ? items : [...items, ...(await listAll(client, nextCursor))];
}

/**
 * The server's threads, last activity first, under the names the user gave them,
 * and which of them have a tab.
 */
export function useThreads() {
  const client = useJuneClient();
  const query = useQuery({
    queryKey: queryKeys.threads.every(),
    queryFn: () => listAll(client),
  });
  const titles = useThreadStore((state) => state.titles);
  const closedIds = useThreadStore((state) => state.closedIds);
  const threads =
    query.data?.map((thread) => ({ ...thread, title: titles[thread.id] ?? thread.title })) ?? NONE;
  return {
    threads,
    open: threads.filter((thread) => !closedIds.includes(thread.id)),
    loaded: query.isSuccess,
    failed: query.isLoadingError,
    retry: () => query.refetch(),
  };
}

/** The one dot or word a thread gets. A failed job shows even while the thread is live. */
export function stateOf({ live, failed }: Thread): "live" | "failed" | undefined {
  if (failed) return "failed";
  return live ? "live" : undefined;
}
