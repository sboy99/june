import type { Thread } from "@june/contracts/threads";
import { useQuery } from "@tanstack/react-query";
import { queryKeys, useJuneClient } from "../../api/react.ts";
import { useThreadStore } from "./store.ts";

const NONE: readonly Thread[] = [];

/**
 * The server's first page of threads, last activity first, under the names the user gave them,
 * and which of them have a tab.
 */
export function useThreads() {
  const client = useJuneClient();
  const query = useQuery({
    queryKey: queryKeys.threads.list(),
    queryFn: () => client.threads.list(),
  });
  const titles = useThreadStore((state) => state.titles);
  const closedIds = useThreadStore((state) => state.closedIds);
  const threads =
    query.data?.items.map((thread) => ({ ...thread, title: titles[thread.id] ?? thread.title })) ??
    NONE;
  return {
    threads,
    open: threads.filter((thread) => !closedIds.includes(thread.id)),
    loaded: query.isSuccess,
    failed: query.isLoadingError,
    retry: () => query.refetch(),
  };
}

/** The one dot or word a thread gets. A live thread says so even after a failed job. */
export function stateOf({ live, failed }: Thread): "live" | "failed" | undefined {
  if (live) return "live";
  return failed ? "failed" : undefined;
}
