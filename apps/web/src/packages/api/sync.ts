import type { LiveEvent } from "@june/contracts/events";
import { type QueryClient, type QueryKey, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import type { JuneClient } from "./client.ts";
import { queryKeys, useJuneClient } from "./react.ts";

/** What a live event says has changed. `ready` follows a gap, so it names everything. */
function keysOf(event: LiveEvent): readonly QueryKey[] {
  if (event.type === "ready") return Object.values(queryKeys).map((area) => area.all);
  if (event.type === "memory_changed") return [queryKeys.memory.all];
  if (event.type === "schedule_changed") return [queryKeys.schedules.all];
  const thread = queryKeys.messages.pages(event.sessionId);
  if (event.type === "warn") return [thread];
  // A message moves its thread up the list.
  if (event.type === "message_changed") return [thread, queryKeys.threads.all];
  if (event.type === "approval_changed") return [queryKeys.approvals.all, thread];
  // A Run posts its result in a thread, and moves it up the list.
  return [queryKeys.jobRuns.all, queryKeys.schedules.all, queryKeys.threads.all, thread];
}

async function readAgain(queryClient: QueryClient, queryKey: QueryKey) {
  // A first read already under way may have missed the ask, and would stand in for this one.
  if (queryKey === queryKeys.approvals.all) await queryClient.cancelQueries({ queryKey });
  await queryClient.invalidateQueries({ queryKey });
}

async function follow(client: JuneClient, queryClient: QueryClient, signal: AbortSignal) {
  for await (const event of client.events(signal)) {
    for (const queryKey of keysOf(event)) void readAgain(queryClient, queryKey);
  }
}

/** Reads again whatever June says has changed, for as long as the caller is mounted. */
export function useLiveSync(): void {
  const client = useJuneClient();
  const queryClient = useQueryClient();
  useEffect(() => {
    const stop = new AbortController();
    // The client reconnects by itself, so it only throws when June refuses it, as a bad token does.
    follow(client, queryClient, stop.signal).catch((error: unknown) => {
      console.error("Live updates stopped", error);
    });
    return () => stop.abort();
  }, [client, queryClient]);
}
