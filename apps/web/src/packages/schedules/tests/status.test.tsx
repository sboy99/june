import { QueryClient } from "@tanstack/react-query";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, test, vi } from "vitest";
import type { JuneClient } from "../../api/client.ts";
import { createFakeClient, type FakeSeed } from "../../api/fake.ts";
import { ApiProvider } from "../../api/react.ts";
import { useJobHealth, useNextRun } from "../status.ts";

const schedule = (id: string, name: string, status?: "paused") => ({
  id,
  name,
  cron: "0 3 * * *",
  prompt: "Do it.",
  ...(status ? { status } : {}),
});

const run = (
  id: string,
  scheduleId: string,
  status: "running" | "succeeded" | "failed" | "denied",
  hour = 10,
) => ({
  id,
  scheduleId,
  status,
  startedAt: `2026-01-02T${hour}:00:00.000Z`,
});

const seed: FakeSeed = {
  schedules: [
    schedule("a", "Watch wind"),
    schedule("b", "Radio scan"),
    schedule("c", "Dusk check"),
    schedule("d", "Cache sweep"),
    schedule("e", "Memory compact", "paused"),
    schedule("f", "New job"),
  ],
  runs: [
    run("r1", "a", "running"),
    run("r2", "b", "succeeded", 11),
    run("r3", "b", "failed", 10),
    run("r4", "c", "failed"),
    run("r5", "d", "denied"),
    run("r6", "e", "failed"),
  ],
};

function renderWith<Result>(hook: () => Result, june: JuneClient) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { readonly children: ReactNode }) => (
    <ApiProvider client={june} queryClient={queryClient}>
      {children}
    </ApiProvider>
  );
  return renderHook(hook, { wrapper });
}

test("maps the latest run of each schedule to run, ok, fail, wait or off", async () => {
  const { result } = renderWith(useJobHealth, createFakeClient({ seed }));

  await waitFor(() =>
    expect(result.current?.map(({ name, health }) => [name, health])).toEqual([
      ["Watch wind", "run"],
      ["Radio scan", "ok"],
      ["Dusk check", "fail"],
      // A denied Run did its work.
      ["Cache sweep", "ok"],
      ["Memory compact", "off"],
      ["New job", "wait"],
    ]),
  );
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

test("names the active schedule that runs next, and counts down to it", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.setSystemTime(Date.parse("2026-01-02T12:00:00.000Z"));
  const june = createFakeClient({
    seed: {
      schedules: [
        { ...schedule("a", "Dusk check"), cron: "0 17 * * *" },
        { ...schedule("b", "Watch wind"), cron: "*/15 * * * *" },
        { ...schedule("c", "Every minute", "paused"), cron: "* * * * *" },
      ],
    },
  });

  const { result } = renderWith(useNextRun, june);

  await waitFor(() => expect(result.current).toEqual({ name: "Watch wind", countdown: "15m" }));

  await act(() => vi.advanceTimersByTimeAsync(5 * 60_000));
  expect(result.current).toEqual({ name: "Watch wind", countdown: "10m" });
});

test("has no next run when nothing is active", async () => {
  const june = createFakeClient({ seed: { schedules: [schedule("a", "Off", "paused")] } });

  const { result } = renderWith(() => ({ next: useNextRun(), jobs: useJobHealth() }), june);

  await waitFor(() => expect(result.current.jobs).toHaveLength(1));
  expect(result.current.next).toBeUndefined();
});
