import type { StreamEventInput } from "@june/contracts/stream";
import { act, cleanup, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { stubLayout } from "./layout.ts";
import { openChat, thread } from "./load.tsx";
import { cancelled, delta, input, meta, pressEnter, sendScripted, type } from "./scripted.tsx";

let restoreLayout: () => void;

beforeEach(() => {
  restoreLayout = stubLayout();
});

afterEach(() => {
  cleanup();
  restoreLayout();
  localStorage.clear();
});

const call = (callId: string, tool: string): StreamEventInput => ({
  type: "tool_call",
  callId,
  tool,
  args: { to: "depot" },
});
const result = (callId: string, ok: boolean): StreamEventInput => ({
  type: "tool_result",
  callId,
  ok,
  output: "",
});

const tools = () =>
  within(screen.getByRole("list", { name: "Tool calls" }))
    .getAllByRole("button")
    .map((row) => row.textContent);

test("shows each tool running, then whether it ran or failed, before June says a word", async () => {
  const { emit, frames } = await sendScripted();

  await emit(meta, call("c1", "route.plan"), call("c2", "noise.count"));
  await frames.next();

  expect(tools()).toEqual(["… toolroute.plan depot", "… toolnoise.count depot"]);
  expect(screen.getAllByRole("article")).toHaveLength(1);

  await emit(result("c1", true), result("c2", false));
  await frames.next();

  expect(tools()).toEqual(["✓ toolroute.plan depot", "✕ toolnoise.count depot"]);
});

test("keeps the tool rows above the reply as it arrives", async () => {
  const { emit, frames, stream } = await sendScripted();
  await emit(meta, call("c1", "route.plan"));
  await frames.next();
  const row = screen.getByRole("button", { name: /route\.plan/ });

  await emit(result("c1", true), delta("We go."));
  await frames.next();
  await act(async () => stream.end());
  await frames.next();

  const reply = screen.getAllByRole("article")[1];
  expect(row.isConnected).toBe(true);
  expect(row.compareDocumentPosition(reply as Node)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
});

const STOPPED = "Stopped. Nothing after this point ran.";
const stop = () => fireEvent.click(screen.getByRole("button", { name: "Stop" }));
const rows = () =>
  [...screen.getByTestId("chat-log").querySelectorAll("article, [role=alert]")].map((row) =>
    row.textContent?.replace(/\d\d:\d\d$/, ""),
  );

test("turns Send into Stop while June works, and Stop cancels the Turn", async () => {
  const { emit, frames, stream, cancel } = await sendScripted();
  expect(screen.queryByRole("button", { name: /Send/ })).toBeNull();
  await emit(meta, delta("We go"));
  await frames.next();

  stop();
  expect(cancel).toHaveBeenCalledExactlyOnceWith("mall");
  // What June had already said when she heard the Stop.
  await emit(delta(" left"), cancelled);
  await act(async () => stream.end());
  await frames.next();
  await emit(delta(" and never right."), call("c9", "files.delete"));
  await frames.next();

  expect(rows()).toEqual(["YOUGo.", "JUNEWe go left", `ERROR${STOPPED}`]);
  expect(document.querySelector("[data-caret]")).toBeNull();
  expect(screen.queryByRole("list", { name: "Tool calls" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
  expect(screen.getByRole("button", { name: /Send/ })).toBeDefined();
  expect(document.activeElement).toBe(input());
});

test("leaves no empty JUNE row when stopped before a word, and no tool running", async () => {
  const { emit, frames } = await sendScripted();
  await emit(meta, call("c1", "route.plan"));
  await frames.next();

  stop();
  await emit(cancelled);
  await frames.next();

  expect(rows()).toEqual(["YOUGo.", `ERROR${STOPPED}`]);
  expect(tools()).toEqual(["– toolroute.plan depot"]);
});

test("says so when the Stop does not reach June, and can be pressed again", async () => {
  const { emit, frames, cancel } = await sendScripted();
  cancel.mockRejectedValueOnce(new Error("offline"));
  await emit(meta, delta("We go"));
  await frames.next();

  await act(async () => stop());

  expect((await screen.findByRole("alert")).textContent).toContain("June didn't get the Stop.");

  await act(async () => stop());
  await emit(cancelled);
  await frames.next();

  expect(cancel).toHaveBeenCalledTimes(2);
  expect(rows()).toEqual(["YOUGo.", "JUNEWe go", `ERROR${STOPPED}`]);
});

test("cancels a Turn stopped before June has the message once she has it", async () => {
  let accept = () => {};
  const cancel = vi.fn(async () => ({ cancelled: true }));
  await openChat({
    threads: [thread([])],
    client: (fake) => ({
      ...fake,
      messages: {
        ...fake.messages,
        send: () =>
          new Promise<void>((resolve) => {
            accept = resolve;
          }),
      },
      cancel,
    }),
  });
  await type("Go.");
  pressEnter();
  await screen.findByRole("button", { name: "Stop" });

  stop();
  expect(cancel).not.toHaveBeenCalled();
  await act(async () => accept());

  expect(cancel).toHaveBeenCalledOnce();
});

test("keeps a stopped exchange above the ones sent after it", async () => {
  await openChat({ threads: [thread([])] });
  await type("First.");
  pressEnter();
  await screen.findByText(/▍/, {}, { timeout: 3000 });
  stop();
  await screen.findByText(STOPPED);

  fireEvent.change(input(), { target: { value: "help" } });
  pressEnter();

  await screen.findByRole("button", { name: "Stop" });
  await vi.waitFor(() => expect(screen.getByRole("button", { name: /Send/ })).toBeDefined(), {
    timeout: 8000,
  });
  // The stored log, read again, holds both exchanges.
  await new Promise((resolve) => setTimeout(resolve, 100));
  expect(rows().map((row) => /^(YOU|JUNE|ERROR)/.exec(row ?? "")?.[0])).toEqual([
    "YOU",
    "JUNE",
    "ERROR",
    "YOU",
    "JUNE",
  ]);
  expect(rows()[0]).toBe("YOUFirst.");
}, 20_000);

const dotOf = (tab: string) =>
  within(screen.getByRole("tab", { name: new RegExp(tab) })).queryByRole("img", {
    name: "June is replying",
  });

test("marks a thread's tab while June works in it, from whichever thread is open", async () => {
  const { emit, frames, stream } = await sendScripted("Go.", {
    tabs: true,
    threads: [thread([]), { id: "depot", title: "Depot", messages: [] }],
  });
  await emit(meta);
  await frames.next();

  expect(dotOf("Mall")?.className).toContain("bg-accent");
  expect(dotOf("Depot")).toBeNull();

  fireEvent.mouseDown(screen.getByRole("tab", { name: "Depot" }), { button: 0 });
  expect(dotOf("Mall")).not.toBeNull();

  await act(async () => stream.end());
  await frames.next();

  expect(dotOf("Mall")).toBeNull();
});

test("keeps a Turn's rows in place when the stored messages take over", async () => {
  await openChat({ threads: [thread([])], speed: Number.POSITIVE_INFINITY });
  await type("Where is the depot?");
  pressEnter();
  const yours = (await screen.findByText("Where is the depot?")).closest("article");

  await vi.waitFor(() => expect(screen.getAllByRole("article")).toHaveLength(2), {
    timeout: 3000,
  });
  await new Promise((resolve) => setTimeout(resolve, 100));

  expect(yours?.isConnected).toBe(true);
});

test("gives up on the stream when June never confirms a Stop", async () => {
  const { emit, frames, cancel } = await sendScripted();
  await emit(meta, delta("We go"));
  await frames.next();

  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    await act(async () => stop());
    await act(() => vi.advanceTimersByTimeAsync(9_000));
    expect(screen.getByRole("button", { name: "Stop" })).toBeDefined();
    await act(() => vi.advanceTimersByTimeAsync(1_000));
  } finally {
    vi.useRealTimers();
  }
  await frames.next();

  expect(cancel).toHaveBeenCalledOnce();
  expect(rows()).toEqual(["YOUGo.", "JUNEWe go", `ERROR${STOPPED}`]);
  expect(screen.getByRole("button", { name: /Send/ })).toBeDefined();
});

test("cancels a Turn stopped before its message was lost on the way", async () => {
  let lose = () => {};
  const cancel = vi.fn(async () => ({ cancelled: true }));
  await openChat({
    threads: [thread([])],
    client: (fake) => ({
      ...fake,
      messages: {
        ...fake.messages,
        send: () =>
          new Promise<void>((_, reject) => {
            lose = () => reject(new Error("offline"));
          }),
      },
      cancel,
    }),
  });
  await type("Go.");
  pressEnter();
  await screen.findByRole("button", { name: "Stop" });

  stop();
  await act(async () => lose());

  expect(cancel).toHaveBeenCalledExactlyOnceWith("mall");
  expect((await screen.findByRole("alert")).textContent).toContain(STOPPED);
});

const june = () => screen.queryByText("Thinking…")?.closest("article")?.textContent;

test("says she is thinking from the send until her first word", async () => {
  const { emit, frames } = await sendScripted();

  expect(june()).toMatch(/^JUNEThinking…/);

  await emit(meta, { type: "thinking" });
  await frames.next();
  expect(june()).toMatch(/^JUNEThinking…/);

  await emit(delta("We go."));
  await frames.next();
  expect(screen.queryByText("Thinking…")).toBeNull();
});

test("drops the thinking state while a tool runs, and shows it again after", async () => {
  const { emit, frames } = await sendScripted();

  await emit(meta, call("c1", "route.plan"));
  await frames.next();
  expect(screen.queryByText("Thinking…")).toBeNull();

  await emit(result("c1", true));
  await frames.next();
  expect(june()).toMatch(/^JUNEThinking…/);
});

test("stops saying she is thinking once the Turn is stopped", async () => {
  const { emit, frames } = await sendScripted();
  await emit(meta);
  await frames.next();

  stop();
  await emit(cancelled);
  await frames.next();

  expect(screen.queryByText("Thinking…")).toBeNull();
});
