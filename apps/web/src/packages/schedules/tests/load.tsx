import { QueryClient } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import { vi } from "vitest";
import type { JuneClient } from "../../api/client.ts";
import { createFakeClient, type FakeSeed } from "../../api/fake.ts";
import { ApiProvider } from "../../api/react.ts";
import { useLiveSync } from "../../api/sync.ts";
import { SchedulesView, type SchedulesViewProps } from "../index.ts";

/** A Friday. The fake and the view read the same pinned clock, which the test can move. */
export const NOW = Date.parse("2026-01-02T12:00:00.000Z");

export const seed: FakeSeed = {
  threads: [{ id: "gate", title: "East gate" }],
  memories: [],
  schedules: [
    {
      id: "wind",
      name: "Wind watch",
      cron: "*/15 * * * *",
      prompt: "Check the wind.",
      sessionId: "gate",
    },
    {
      id: "radio",
      name: "Radio scan",
      cron: "0 18 * * 1-5",
      prompt: "Scan the radio.",
      sessionId: "gate",
    },
    {
      id: "compact",
      name: "Memory compact",
      cron: "30 3 * * *",
      prompt: "Delete old memories.",
      status: "paused",
    },
  ],
  runs: [
    { id: "r1", scheduleId: "wind", status: "succeeded", startedAt: "2026-01-02T11:00:00.000Z" },
    {
      id: "r2",
      scheduleId: "radio",
      status: "failed",
      error: "No signal on 104.7.",
      startedAt: "2026-01-02T11:30:00.000Z",
    },
  ],
};

function Synced(props: SchedulesViewProps) {
  useLiveSync();
  return <SchedulesView {...props} />;
}

type Options = {
  readonly seeded?: FakeSeed;
  /** Changes the fake before the view sees it. */
  readonly client?: (fake: JuneClient) => JuneClient;
  readonly view?: SchedulesViewProps;
};

export function renderSchedules({
  seeded = seed,
  client = (fake) => fake,
  view = {},
}: Options = {}) {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.setSystemTime(NOW);
  const june = client(createFakeClient({ seed: seeded }));
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <ApiProvider client={june} queryClient={queryClient}>
      <Synced {...view} />
    </ApiProvider>,
  );
  return { june };
}

/** The row of the schedule called `name`. */
export const row = async (name: string) => {
  const list = await screen.findByRole("list", { name: "Schedules" });
  const heading = within(list).getByRole("heading", { name });
  return within(heading.closest("li") as HTMLElement);
};
