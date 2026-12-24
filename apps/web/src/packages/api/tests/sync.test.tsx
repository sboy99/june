import type { LiveEvent } from "@june/contracts/events";
import { sessionIdSchema } from "@june/contracts/ids";
import { QueryClient, useQuery } from "@tanstack/react-query";
import { cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";
import { createFakeClient } from "../fake.ts";
import { ApiProvider, queryKeys } from "../react.ts";
import { useLiveSync } from "../sync.ts";

afterEach(cleanup);

const ID = sessionIdSchema.parse("s1");
const keys = {
  threads: queryKeys.threads.every(),
  messages: queryKeys.messages.pages(ID),
  approvals: queryKeys.approvals.list({ sessionId: ID }),
  schedules: queryKeys.schedules.list(),
  jobRuns: queryKeys.jobRuns.list(),
  memory: queryKeys.memory.list(),
};
type Area = keyof typeof keys;
const areas = Object.keys(keys) as Area[];

/** A live channel the test writes to. */
function channel() {
  let push = (_: LiveEvent) => {};
  let signalled: AbortSignal | undefined;
  return {
    emit: (event: unknown) => push(event as LiveEvent),
    signal: () => signalled,
    events: async function* (signal?: AbortSignal) {
      signalled = signal;
      while (true) {
        yield await new Promise<LiveEvent>((resolve) => {
          push = resolve;
        });
      }
    },
  };
}

type ReaderProps = { readonly area: Area; readonly onRead: (area: Area) => void };

function Reader({ area, onRead }: ReaderProps) {
  useQuery({
    queryKey: keys[area],
    queryFn: () => {
      onRead(area);
      return area;
    },
    staleTime: Number.POSITIVE_INFINITY,
  });
  return null;
}

function Sync() {
  useLiveSync();
  return null;
}

/** Reads every area once, and counts how often each is read again. */
function open() {
  const live = channel();
  let reads: readonly Area[] = [];
  const onRead = (area: Area) => {
    reads = [...reads, area];
  };
  const view = render(
    <ApiProvider
      client={{ ...createFakeClient(), events: live.events }}
      queryClient={new QueryClient()}
    >
      {areas.map((area) => (
        <Reader key={area} area={area} onRead={onRead} />
      ))}
      <Sync />
    </ApiProvider>,
  );
  const again = () => areas.filter((area) => reads.filter((read) => read === area).length > 1);
  return { ...view, live, again };
}

test.each<[string, object, Area[]]>([
  ["ready", { type: "ready" }, areas],
  ["approval_changed", { type: "approval_changed", sessionId: ID }, ["messages", "approvals"]],
  ["memory_changed", { type: "memory_changed" }, ["memory"]],
  ["schedule_changed", { type: "schedule_changed" }, ["schedules"]],
  [
    "job_changed",
    { type: "job_changed", sessionId: ID },
    ["threads", "messages", "schedules", "jobRuns"],
  ],
  ["warn", { type: "warn", sessionId: ID }, ["messages"]],
  ["message_changed", { type: "message_changed", sessionId: ID }, ["threads", "messages"]],
])("reads again what %s names", async (_, event, named) => {
  const { live, again } = open();

  live.emit(event);

  await waitFor(() => expect(again()).toEqual(named));
});

test("stops listening when the app goes", async () => {
  const { live, unmount } = open();

  unmount();

  expect(live.signal()?.aborted).toBe(true);
});
