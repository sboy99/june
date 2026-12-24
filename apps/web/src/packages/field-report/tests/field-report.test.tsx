import { type SessionId, sessionIdSchema } from "@june/contracts/ids";
import { QueryClient } from "@tanstack/react-query";
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";
import { createHttpClient, type JuneClient } from "../../api/client.ts";
import { createFakeClient, type FakeSeed } from "../../api/fake.ts";
import { ApiProvider } from "../../api/react.ts";
import { FieldReport } from "../index.ts";

const GATE = sessionIdSchema.parse("gate");

afterEach(cleanup);

const seed: FakeSeed = {
  threads: [
    {
      id: "gate",
      title: "East gate",
      state: {
        threat: { choir: 30, weepers: 4, crowned: 0 },
        legs: [
          { name: "loading dock", status: "done" },
          { name: "drainage line", status: "current" },
          { name: "rail cut", status: "ahead" },
        ],
      },
    },
    { id: "quiet", title: "Quiet" },
  ],
  schedules: [{ id: "w", name: "Watch Wind", cron: "0 3 * * *", prompt: "Check the wind." }],
  runs: [{ id: "r1", scheduleId: "w", status: "failed" }],
};

function renderReport(june: JuneClient, threadId: SessionId | undefined) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <ApiProvider client={june} queryClient={queryClient}>
      <FieldReport threadId={threadId} />
    </ApiProvider>,
  );
}

const section = (name: string) => within(screen.getByRole("region", { name }));
const lines = (name: string) =>
  section(name)
    .getAllByRole("listitem")
    .map((item) => item.textContent);

test("shows the thread's threat counts, one bar per five", async () => {
  renderReport(createFakeClient({ seed }), GATE);

  await section("Threat").findByText("choir");

  expect(lines("Threat")).toEqual(["choir30 ▮▮▮▮▮▮", "weepers~4 ▮", "crowned0"]);
});

test("shows how far along the route's legs are", async () => {
  renderReport(createFakeClient({ seed }), GATE);

  await section("Legs").findByText(/loading dock/);

  expect(lines("Legs")).toEqual([
    "✓ 01 loading dockdone",
    "▸ 02 drainage linecurrent",
    "  03 rail cutahead",
  ]);
});

test("lists each job's health under a dotted name", async () => {
  renderReport(createFakeClient({ seed }), GATE);

  await section("Jobs").findByText("watch.wind");

  expect(lines("Jobs")).toEqual(["watch.windfail"]);
});

test.each([sessionIdSchema.parse("quiet"), undefined])(
  "has no threat or legs for thread %s",
  async (threadId) => {
    renderReport(createFakeClient({ seed }), threadId);

    await section("Jobs").findByText("watch.wind");

    expect(await section("Threat").findByText("Nothing yet.")).toBeDefined();
    expect(await section("Legs").findByText("Nothing yet.")).toBeDefined();
  },
);

test("has empty threat and legs from a server, which has no source for them", async () => {
  const june = createHttpClient({
    baseUrl: "http://june.test",
    fetch: async () => Response.json([]),
  });

  renderReport(june, GATE);

  expect(await section("Threat").findByText("Nothing yet.")).toBeDefined();
  expect(await section("Legs").findByText("Nothing yet.")).toBeDefined();
});

test("says what to do when threat and legs did not load", async () => {
  const fake = createFakeClient({ seed });
  const june: JuneClient = {
    ...fake,
    threads: { ...fake.threads, state: () => Promise.reject(new Error("down")) },
  };

  renderReport(june, GATE);

  expect(await section("Threat").findByText("Didn't load. Reload to retry.")).toBeDefined();
  expect(await section("Legs").findByText("Didn't load. Reload to retry.")).toBeDefined();
});
