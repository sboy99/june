import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, test } from "vitest";
import type { SeedThread } from "../../api/fake.ts";
import { ROW, stubLayout } from "./layout.ts";
import { openChat } from "./load.tsx";

let restoreLayout: () => void;

beforeEach(() => {
  restoreLayout = stubLayout();
});

afterEach(() => {
  cleanup();
  restoreLayout();
  localStorage.clear();
});

/** Lines "<name> 1" to "<name> <count>", oldest first. */
const long = (name: string, count: number, minutesAgo = 0): SeedThread => ({
  id: name,
  title: name,
  messages: Array.from({ length: count }, (_, index) => ({
    role: "user",
    content: `${name} ${index + 1}.`,
    createdAt: new Date(
      Date.UTC(2026, 0, 15) - (minutesAgo + count - index) * 60_000,
    ).toISOString(),
  })),
});

const line = (text: string) => screen.queryByText(text);
const scroller = () => screen.getByTestId("chat-log");

test("opens a long thread at its newest line, holding only the rows near the screen", async () => {
  await openChat({ threads: [long("mall", 100)] });

  await screen.findByText("mall 100.");

  expect(screen.getAllByRole("article").length).toBeLessThan(30);
  expect(line("mall 1.")).toBeNull();
});

/** Long enough for a virtual list to finish a scroll: it checks on it over animation frames. */
const QUIET_MS = 100;

/** Waits until the log has stopped moving and changing. */
async function settled() {
  const snapshot = () => `${scroller().scrollTop} ${scroller().innerHTML}`;
  let before = "";
  while (before !== snapshot()) {
    before = snapshot();
    await new Promise((resolve) => setTimeout(resolve, QUIET_MS));
  }
}

/** Opens the chat and waits for `newest`, the line a thread opens at. */
async function openAt(newest: string, options: Parameters<typeof openChat>[0]) {
  await openChat(options);
  await screen.findByText(newest);
  await settled();
}

/** Scrolls up, as far as it goes, until `text` is on the screen. */
const scrollUpTo = (text: string) =>
  waitFor(() => {
    scroller().scrollTop = 0;
    fireEvent.scroll(scroller());
    expect(line(text)).not.toBeNull();
  });

test("reads older pages as the user scrolls up, back to the first line", async () => {
  await openAt("mall 250.", { threads: [long("mall", 250)] });

  await scrollUpTo("mall 1.");

  expect(line("mall 250.")).toBeNull();
});

test("keeps the line being read in place when an older page arrives above it", async () => {
  await openAt("mall 250.", { threads: [long("mall", 250)] });

  scroller().scrollTop = 0;
  // Line 151 is the oldest of the newest page.
  await screen.findByText("mall 151.");

  // The hundred older rows went in above, and the scroll moved down past them.
  await waitFor(() => expect(scroller().scrollTop).toBeGreaterThan(50 * ROW));
  expect(line("mall 151.")).not.toBeNull();
});

test("says an older page did not load, and tries again", async () => {
  let down = true;
  await openAt("mall 150.", {
    threads: [long("mall", 150)],
    client: (fake) => ({
      ...fake,
      messages: {
        ...fake.messages,
        list: (id, query) =>
          down && query?.cursor
            ? Promise.reject(new Error("offline"))
            : fake.messages.list(id, query),
      },
    }),
  });
  scroller().scrollTop = 0;
  expect((await screen.findByRole("alert")).textContent).toBe("Older lines didn't load.");
  expect(line("mall 150.")).toBeNull();

  down = false;
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));

  await scrollUpTo("mall 1.");
  expect(screen.queryByRole("alert")).toBeNull();
});

const openTab = (name: string) =>
  fireEvent.mouseDown(screen.getByRole("tab", { name }), { button: 0 });

/** The row at the top of the screen and how far into it the reader is. */
function atTop() {
  const rows = [...scroller().querySelectorAll<HTMLElement>("[data-index]")].map((row) => ({
    text: row.textContent,
    start: Number(/translateY\((.*)px\)/.exec(row.style.transform)?.[1]),
  }));
  const top = scroller().scrollTop;
  const row = rows.find(({ start }) => start + ROW > top);
  return row && { text: row.text, into: top - row.start };
}

const TWO = [long("mall", 250), long("depot", 80, 1000)];

/** Scrolls to `top` and lets the log come to rest. */
async function scrollTo(top: number) {
  scroller().scrollTop = top;
  await settled();
}

test("comes back to a thread where it was left, older pages and all", async () => {
  await openAt("mall 250.", { tabs: true, threads: TWO });
  await scrollUpTo("mall 1.");
  await scrollTo(3000);
  const left = atTop();
  openTab("depot");
  await screen.findByText("depot 80.");
  await settled();
  openTab("mall");

  await waitFor(() => expect(atTop()).toEqual(left));
});

test("comes back to the newest line of a thread left there", async () => {
  await openAt("mall 250.", { tabs: true, threads: TWO });

  openTab("depot");
  await screen.findByText("depot 80.");
  await settled();
  await scrollTo(0);
  openTab("mall");

  expect(await screen.findByText("mall 250.")).toBeDefined();
  openTab("depot");
  expect(await screen.findByText("depot 1.")).toBeDefined();
});

test("still reads older lines when the top is reached while the thread is being re-read", async () => {
  let release = () => {};
  let gate = Promise.resolve();
  await openAt("mall 250.", {
    tabs: true,
    threads: TWO,
    client: (fake) => ({
      ...fake,
      messages: {
        ...fake.messages,
        list: async (id, query) => {
          await gate;
          return fake.messages.list(id, query);
        },
      },
    }),
  });
  openTab("depot");
  await screen.findByText("depot 80.");
  gate = new Promise((resolve) => {
    release = resolve;
  });
  openTab("mall");
  await screen.findByText("mall 250.");
  await settled();
  await scrollTo(0);

  release();

  await waitFor(() => expect(scroller().scrollTop).toBeGreaterThan(50 * ROW));
});
