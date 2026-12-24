import { cleanup, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { stubLayout } from "./layout.ts";
import { at, openChat, thread } from "./load.tsx";

let restoreLayout: () => void;

beforeEach(() => {
  restoreLayout = stubLayout();
});

afterEach(() => {
  cleanup();
  restoreLayout();
  localStorage.clear();
});

const rows = () => screen.getAllByRole("article");
const texts = () => rows().map((row) => row.textContent);

test("shows what was asked and what June answered, oldest first", async () => {
  await openChat({
    threads: [
      thread([
        { role: "user", content: "Get me to the east gate.", createdAt: at(9, 5) },
        { role: "assistant", content: "We go the drainage line.", createdAt: at(9, 6) },
      ]),
    ],
  });

  await screen.findAllByRole("article");

  expect(texts()).toEqual([
    "YOUGet me to the east gate.09:05",
    "JUNEWe go the drainage line.09:06",
  ]);
  expect(screen.getByRole("region", { name: "Chat" })).toBeDefined();
});

test("spaces June's paragraphs and puts what she did and what it cost under them", async () => {
  await openChat({
    threads: [
      thread([
        {
          role: "assistant",
          content: "Limping means slow.\n\nAbout ninety minutes.",
          createdAt: at(9, 6),
          diff: [
            { kind: "did", text: "pharmacy marked no-go" },
            { kind: "cost", text: "forty minutes" },
          ],
        },
      ]),
    ],
  });

  const [reply] = await screen.findAllByRole("article");

  expect([...(reply?.querySelectorAll("p") ?? [])].map((p) => p.textContent)).toEqual([
    "Limping means slow.",
    "About ninety minutes.",
  ]);
  const outcome = within(screen.getByRole("list", { name: "Outcome" })).getAllByRole("listitem");
  expect(outcome.map((line) => line.textContent)).toEqual([
    "+ did pharmacy marked no-go",
    "− cost forty minutes",
  ]);
});

const toolGroups = () =>
  screen.getAllByRole("list", { name: "Tool calls" }).map((group) =>
    within(group)
      .getAllByRole("button")
      .map((row) => row.textContent),
  );

test("groups three tool calls above the reply they fed, with mark, args and duration", async () => {
  await openChat({
    threads: [
      thread([
        { role: "user", content: "Go.", createdAt: at(9, 5) },
        {
          role: "assistant",
          content: "Done.",
          createdAt: at(9, 6),
          toolCalls: [
            { tool: "memory.recall", args: { query: "mara, overpass" }, durationMs: 200 },
            {
              tool: "route.plan",
              args: { avoid: ["choir", "weepers"], pace: "slow" },
              durationMs: 1400,
            },
            { tool: "radio.scan", ok: false },
          ],
        },
      ]),
    ],
  });

  await screen.findByRole("list", { name: "Tool calls" });

  expect(toolGroups()).toEqual([
    [
      "✓ toolmemory.recall mara, overpass0.2s",
      "✓ toolroute.plan avoid: choir, weepers · pace: slow1.4s",
      "✕ toolradio.scan",
    ],
  ]);
  const inOrder = [...screen.getByRole("region").querySelectorAll("article, ul")];
  expect(inOrder.map((part) => part.getAttribute("aria-label") ?? part.textContent)).toEqual([
    "YOUGo.09:05",
    "Tool calls",
    "JUNEDone.09:06",
  ]);
});

test("marks a denied call with a cross, and one that never ran with neither", async () => {
  await openChat({
    threads: [
      thread([
        {
          role: "assistant",
          content: "Left it.",
          toolCalls: [
            { tool: "files.delete", verdict: "deny", ok: null },
            { tool: "files.write", ok: null },
          ],
        },
      ]),
    ],
  });

  await screen.findByRole("list", { name: "Tool calls" });

  expect(toolGroups()).toEqual([["✕ toolfiles.delete", "– toolfiles.write"]]);
});

test("puts the calls of a turn with no reply under what was asked, as one group with the next", async () => {
  await openChat({
    threads: [
      thread([
        { role: "user", content: "Go.", toolCalls: [{ tool: "route.plan" }] },
        { role: "assistant", content: "Done.", toolCalls: [{ tool: "radio.scan" }] },
      ]),
    ],
  });

  await screen.findByRole("list", { name: "Tool calls" });

  expect(toolGroups()).toEqual([["✓ toolroute.plan", "✓ toolradio.scan"]]);
  expect(texts().map((text) => text?.slice(0, 3))).toEqual(["YOU", "JUN"]);
});

test("shows a warning and an error as their own rows, whoever they came from", async () => {
  await openChat({
    threads: [
      thread([
        { role: "assistant", kind: "warn", content: "Choir ahead.", createdAt: at(9, 7) },
        {
          role: "assistant",
          kind: "error",
          content: "radio.scan failed. Retrying in five minutes.",
          createdAt: at(9, 8),
        },
      ]),
    ],
  });

  expect((await screen.findByRole("status")).textContent).toBe("WARNChoir ahead.09:07");
  expect(screen.getByRole("alert").textContent).toBe(
    "ERRORradio.scan failed. Retrying in five minutes.09:08",
  );
});

test("reads a scheduled result as June's", async () => {
  await openChat({
    threads: [thread([{ role: "assistant", kind: "scheduled_result", content: "Wind north." }])],
  });

  expect((await screen.findByRole("article")).textContent).toMatch(/^JUNEWind north\./);
});

test("ends a reply that has a chord with the chord line", async () => {
  await openChat({
    threads: [
      thread([
        { role: "assistant", content: "Gate is yours.", chord: "[ Em — C — G — D ]" },
        { role: "user", content: "Thanks." },
      ]),
    ],
  });

  const chord = await screen.findByText("[ Em — C — G — D ]", { exact: false });

  expect(chord.textContent).toBe("[ Em — C — G — D ] soft strum");
  const [reply, next] = rows();
  expect(reply?.compareDocumentPosition(chord)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  expect(next?.compareDocumentPosition(chord)).toBe(Node.DOCUMENT_POSITION_PRECEDING);
});

const EMPTY = "Nothing on the wire yet.";

test("says an empty thread is empty", async () => {
  await openChat({ threads: [thread([])] });

  expect(await screen.findByText(EMPTY)).toBeDefined();
  expect(screen.queryByRole("article")).toBeNull();
});

test("says the same when there is no thread at all", async () => {
  await openChat({ threads: [] });

  expect(await screen.findByText(EMPTY)).toBeDefined();
});

test("says it is reading, not that there is nothing, until the log is in", async () => {
  await openChat({
    client: (fake) => ({
      ...fake,
      messages: { ...fake.messages, list: () => new Promise(() => {}) },
    }),
  });

  expect(screen.getByText("Reading the log.")).toBeDefined();
  expect(screen.queryByText(EMPTY)).toBeNull();
});

test.each(["threads", "messages"] as const)(
  "offers to try again when the %s do not load",
  async (area) => {
    let down = true;
    await openChat({
      threads: [thread([{ role: "user", content: "Go." }])],
      client: (fake) => {
        const list = fake[area].list as (...args: unknown[]) => Promise<never>;
        const flaky = (...args: unknown[]) =>
          down ? Promise.reject(new Error("offline")) : list(...args);
        return { ...fake, [area]: { ...fake[area], list: flaky } };
      },
    });
    expect((await screen.findByRole("alert")).textContent).toBe("The log didn't load.");

    down = false;
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));

    expect((await screen.findByRole("article")).textContent).toContain("Go.");
  },
);

test("reads another thread when its tab is opened", async () => {
  await openChat({
    tabs: true,
    threads: [
      thread([{ role: "user", content: "Go.", createdAt: at(9, 0) }]),
      {
        id: "depot",
        title: "Depot",
        messages: [{ role: "user", content: "How full?", createdAt: at(8, 0) }],
      },
    ],
  });
  await screen.findByText("Go.");

  fireEvent.mouseDown(screen.getByRole("tab", { name: "Depot" }), { button: 0 });

  expect(await screen.findByText("How full?")).toBeDefined();
  expect(screen.queryByText("Go.")).toBeNull();
});

test("says which step a clicked tool row is", async () => {
  const openInVisualize = vi.fn();
  await openChat({
    threads: [
      thread([{ role: "assistant", content: "Done.", toolCalls: [{ tool: "route.plan" }] }]),
    ],
    openInVisualize,
  });

  fireEvent.click(await screen.findByRole("button", { name: /route\.plan/ }));

  expect(openInVisualize).toHaveBeenCalledWith({ traceId: "mall-m1-trace", callId: "mall-m1-c1" });
});
