import { act, cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { JuneClient } from "../../api/client.ts";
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

const memories = [
  { id: "m-old", content: "mara: left ankle, day 3", kind: "semantic", createdAt: at(8, 0) },
  { id: "m-new", content: "east gate: opens at dusk", kind: "semantic", createdAt: at(9, 0) },
] as const;

const input = () => screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Message June" });
const trigger = () => screen.getByRole("button", { name: "Add context and tools" });
const items = () => screen.getAllByRole("menuitem");
const item = (name: RegExp) => screen.getByRole("menuitem", { name });
const off = (name: RegExp) => item(name).getAttribute("aria-disabled") === "true";
const chips = () =>
  screen.queryAllByRole("button", { name: /^Remove / }).map((b) => b.getAttribute("aria-label"));

const type = (text: string) => fireEvent.change(input(), { target: { value: text } });
const pressEnter = () => fireEvent.keyDown(input(), { key: "Enter" });

/** A Ctrl+Shift shortcut, as typed in the input. jsdom is not a Mac. */
const shortcut = (key: string) =>
  act(async () => {
    input().focus();
    fireEvent.keyDown(input(), { key, ctrlKey: true, shiftKey: true });
  });

async function openMenu() {
  trigger().focus();
  fireEvent.keyDown(trigger(), { key: "Enter" });
  await screen.findByRole("menu");
}

async function choose(name: RegExp) {
  await openMenu();
  await act(async () => fireEvent.click(item(name)));
}

type Options = NonNullable<Parameters<typeof openChat>[0]>;

/** An empty thread, on a fake that records what is sent and never answers. */
async function open(options: Options = {}) {
  const send = vi.fn<JuneClient["messages"]["send"]>(() => new Promise<void>(() => {}));
  await openChat({
    threads: [thread([])],
    memories,
    client: (fake) => ({ ...fake, messages: { ...fake.messages, send } }),
    ...options,
  });
  await screen.findByText("Nothing on the wire yet.");
  const sent = () => send.mock.calls.map(([, message]) => message);
  return { sent };
}

test("lists each item with its shortcut, and disables those with no view yet", async () => {
  await open();

  await openMenu();

  expect(items().map((row) => row.textContent)).toEqual([
    "@ Attach memoryCtrl+Shift+E",
    "route.planCtrl+Shift+L",
    "Count the noiseCtrl+Shift+X",
    "Schedule this…Ctrl+Shift+K",
    "Visualize next sendCtrl+Shift+Y",
  ]);
  expect(off(/Schedule this/)).toBe(true);
  expect(off(/Visualize next send/)).toBe(true);
  expect(off(/Attach memory/)).toBe(false);
});

test("attaches the newest memory not yet attached, and sends the chips as attachments", async () => {
  const { sent } = await open();
  type("How is she?");

  await choose(/Attach memory/);
  await waitFor(() => expect(chips()).toEqual(["Remove east gate: opens at dusk"]));
  await shortcut("E");
  await waitFor(() => expect(chips()).toHaveLength(2));
  fireEvent.click(screen.getByRole("button", { name: "Remove east gate: opens at dusk" }));
  pressEnter();

  expect(sent()).toEqual([
    expect.objectContaining({
      text: "How is she?",
      attachments: [{ type: "memory", memoryId: "m-old" }],
    }),
  ]);
  expect(chips()).toEqual([]);
});

test("keeps the attachments when an unsent message is retried", async () => {
  const send = vi.fn<JuneClient["messages"]["send"]>().mockRejectedValue(new Error("offline"));
  await open({ client: (fake) => ({ ...fake, messages: { ...fake.messages, send } }) });
  type("How is she?");
  await choose(/Attach memory/);
  await waitFor(() => expect(chips()).toHaveLength(1));

  pressEnter();
  fireEvent.click(await screen.findByRole("button", { name: "Retry" }));

  await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
  expect(send.mock.calls[1]?.[1].attachments).toEqual([{ type: "memory", memoryId: "m-new" }]);
});

test("says so when there is no memory left to attach, or memory does not load", async () => {
  await open({ memories: [] });
  await shortcut("E");
  expect(await screen.findByText("Nothing left to attach.")).toBeDefined();
  cleanup();

  await open({
    client: (fake) => ({
      ...fake,
      memory: { ...fake.memory, list: () => Promise.reject(new Error("not implemented")) },
    }),
  });
  await shortcut("E");

  expect(await screen.findByText("Memory didn't load. Attach it again to retry.")).toBeDefined();
  expect(chips()).toEqual([]);
});

test("starts the message with a route, keeping what was typed, and returns to the input", async () => {
  const { sent } = await open();

  await choose(/route\.plan/);
  await waitFor(() => expect(document.activeElement).toBe(input()));
  expect(input().value).toBe("Route to ");

  type("the depot");
  await shortcut("L");
  await shortcut("L");

  expect(input().value).toBe("Route to the depot");
  expect(sent()).toEqual([]);
});

test("counts the noise at once, leaving the draft, and not while June is replying", async () => {
  const { sent } = await open();
  type("Later.");

  await choose(/Count the noise/);

  expect(sent().map(({ text }) => text)).toEqual(["Count the noise"]);
  expect(input().value).toBe("Later.");
  await screen.findAllByRole("article");
  await shortcut("X");
  await openMenu();
  expect(off(/Count the noise/)).toBe(true);
  expect(sent()).toHaveLength(1);
});

test("closes the menu when a shortcut is pressed while it is open", async () => {
  await open();
  await openMenu();

  await act(async () => {
    fireEvent.keyDown(document.activeElement ?? document.body, {
      key: "L",
      ctrlKey: true,
      shiftKey: true,
    });
  });

  await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
  expect(document.activeElement).toBe(input());
});

test("schedules what is typed, once there is somewhere to", async () => {
  const onSchedule = vi.fn();
  await open({ onSchedule });
  type("  Count the noise every morning ");

  await choose(/Schedule this/);

  expect(onSchedule).toHaveBeenCalledWith("Count the noise every morning");
});

test("opens Visualize with the next send only, once turned on", async () => {
  const openInVisualize = vi.fn();
  await openChat({ threads: [thread([])], openInVisualize, speed: Number.POSITIVE_INFINITY });
  await screen.findByText("Nothing on the wire yet.");
  const sendAndWait = async (text: string, rows: number) => {
    type(text);
    await act(async () => pressEnter());
    await waitFor(() => expect(screen.getAllByRole("article")).toHaveLength(rows));
    await waitFor(() => expect(screen.queryByText("Thinking…")).toBeNull());
    await waitFor(() => expect(document.querySelector("[data-caret]")).toBeNull());
  };

  await choose(/Visualize next send/);
  expect(screen.getByText("Next send opens in Visualize.")).toBeDefined();
  expect(openInVisualize).not.toHaveBeenCalled();
  await openMenu();
  expect(item(/Visualize next send/).textContent).toContain("✓");
  fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });

  await sendAndWait("help", 2);
  await sendAndWait("help", 4);

  // With no step named: the run just sent.
  expect(openInVisualize.mock.calls).toEqual([[]]);
  expect(screen.queryByText("Next send opens in Visualize.")).toBeNull();
});
