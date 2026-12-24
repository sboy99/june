import { act, cleanup, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { JuneClient } from "../../api/client.ts";
import { JuneError } from "../../api/errors.ts";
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

const texts = () => screen.queryAllByRole("article").map((row) => row.textContent);

test("shows your row the moment you press Enter, and empties the input", async () => {
  await openChat({
    threads: [thread([])],
    client: (fake) => ({
      ...fake,
      messages: { ...fake.messages, send: () => new Promise<void>(() => {}) },
    }),
  });
  await type("Get me to the east gate.");

  pressEnter();

  expect(await screen.findByText("Get me to the east gate.")).toBeDefined();
  expect(texts()).toEqual([
    expect.stringMatching(/^YOUGet me to the east gate\./),
    expect.stringMatching(/^JUNEThinking…/),
  ]);
  expect(input().value).toBe("");
});

test("leaves Shift+Enter to the input, and sends nothing that is only spaces", async () => {
  const send = vi.fn();
  await openChat({
    threads: [thread([])],
    client: (fake) => ({ ...fake, messages: { ...fake.messages, send } }),
  });
  await type("Two of us.");

  const newLine = pressEnter({ shiftKey: true });
  fireEvent.change(input(), { target: { value: "  \n " } });
  pressEnter();

  expect(newLine).toBe(true);
  expect(send).not.toHaveBeenCalled();
});

const reply = () => screen.getAllByRole("article")[1];

test("streams June's reply in, with a caret until she is done", async () => {
  const { emit, frames, stream } = await sendScripted();

  await emit(meta, delta("We go the "));
  await frames.next();
  await emit(delta("drainage line."));
  await frames.next();

  expect(reply()?.textContent).toContain("We go the drainage line.▍");

  await act(async () => stream.end());
  await frames.next();

  expect(reply()?.textContent).toContain("We go the drainage line.");
  expect(reply()?.querySelector("[data-caret]")).toBeNull();
});

test("renders 4,000 tokens at most once a frame", async () => {
  const { emit, frames, onRender } = await sendScripted();
  await emit(meta, delta("start "));
  await frames.next();
  await frames.next();
  onRender.mockClear();
  const FRAMES = 40;
  const TOKENS = 100;

  for (let frame = 0; frame < FRAMES; frame++) {
    for (let token = 0; token < TOKENS; token++) await emit(delta("x"));
    expect(onRender).toHaveBeenCalledTimes(frame);
    await frames.next();
  }

  expect(onRender).toHaveBeenCalledTimes(FRAMES);
  expect(reply()?.textContent).toContain("x".repeat(FRAMES * TOKENS));
}, 20_000);

test("holds the next message while June is replying", async () => {
  const { emit, frames, stream, sent } = await sendScripted();
  await emit(meta);
  await frames.next();

  fireEvent.change(input(), { target: { value: "And then?" } });
  pressEnter();

  expect(sent()).toEqual(["Go."]);
  expect(input().value).toBe("And then?");

  await act(async () => stream.end());
  await frames.next();
  await act(async () => pressEnter());

  expect(sent()).toEqual(["Go.", "And then?"]);
});

test("shows each message once when the fake stores the Turn", async () => {
  await openChat({ threads: [thread([])], speed: Number.POSITIVE_INFINITY });
  await type("Where is the depot?");

  pressEnter();

  await vi.waitFor(() => expect(texts()).toHaveLength(2), { timeout: 3000 });
  await vi.waitFor(() => expect(document.querySelector("[data-caret]")).toBeNull());
  expect(texts().filter((text) => text?.startsWith("YOU"))).toHaveLength(1);
  expect(texts().filter((text) => text?.startsWith("JUNE"))).toHaveLength(1);
});

const errorRow = () => screen.findByRole("alert");
const retry = async () =>
  fireEvent.click(within(await errorRow()).getByRole("button", { name: "Retry" }));

test("shows ERROR with Retry when a message is not sent, and sends it again as the same", async () => {
  const send = vi.fn<JuneClient["messages"]["send"]>();
  await openChat({
    threads: [thread([])],
    speed: Number.POSITIVE_INFINITY,
    client: (fake) => ({
      ...fake,
      messages: {
        ...fake.messages,
        send: send
          .mockRejectedValueOnce(new Error("offline"))
          .mockImplementation(fake.messages.send),
      },
    }),
  });
  await type("Go.");

  pressEnter();

  expect((await errorRow()).textContent).toContain("Not sent.");
  expect(texts()[0]).toMatch(/^YOUGo\./);

  await retry();

  await vi.waitFor(() => expect(texts().some((text) => text?.startsWith("JUNE"))).toBe(true));
  expect(screen.queryByRole("alert")).toBeNull();
  expect(texts().filter((text) => text?.startsWith("YOU"))).toHaveLength(1);
  expect(send.mock.calls[1]?.[1]).toEqual(send.mock.calls[0]?.[1]);
});

test("shows what June said went wrong, and asks again as a new message", async () => {
  const { emit, frames, stream, sent } = await sendScripted();
  await emit(meta, { type: "error", code: "model_unavailable", message: "The model is down." });
  await act(async () => stream.end());
  await frames.next();

  expect((await errorRow()).textContent).toContain("The model is down.");

  await retry();

  expect(sent()).toEqual(["Go.", "Go."]);
});

test("keeps what had arrived when the stream drops, under an ERROR", async () => {
  const { emit, frames, stream } = await sendScripted();
  await emit(meta, delta("We go"));
  await act(async () => stream.fail(new Error("gone")));
  await frames.next();

  expect((await errorRow()).textContent).toContain("The line dropped");
  expect(reply()?.textContent).toContain("We go");
  expect(reply()?.querySelector("[data-caret]")).toBeNull();
});

test("shows an event once, however often it arrives", async () => {
  const { emit, frames } = await sendScripted();

  await emit({ ...meta, id: 1 }, { ...delta("We go."), id: 2 });
  await frames.next();
  await emit({ ...delta("We go."), id: 2 }, { ...delta(" Now."), id: 3 });
  await frames.next();

  expect(reply()?.textContent).toContain("We go. Now.");
  expect(reply()?.textContent).not.toContain("We go.We go.");
});

test("offers Retry when June cancels a Turn nobody stopped", async () => {
  const { emit, frames, sent } = await sendScripted();
  await emit(meta, delta("We go"), cancelled);
  await frames.next();

  expect((await errorRow()).textContent).toContain("She was cut off before she finished.");
  expect((await errorRow()).textContent).not.toContain("Stopped.");

  await retry();

  expect(sent()).toEqual(["Go.", "Go."]);
});

test("asks under a new key when June answered that the message cannot be sent", async () => {
  const send = vi.fn<JuneClient["messages"]["send"]>();
  await openChat({
    threads: [thread([])],
    client: (fake) => {
      // The app's own class: `openChat` loads the modules afresh.
      send.mockImplementation(async () => {
        const { JuneError } = await import("../../api/errors.ts");
        throw new JuneError("not_found", "no Turn to stream");
      });
      return { ...fake, messages: { ...fake.messages, send } };
    },
  });
  await type("Go.");
  pressEnter();

  await retry();

  await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(2));
  expect(send.mock.calls[1]?.[1].idempotencyKey).not.toBe(send.mock.calls[0]?.[1].idempotencyKey);
});

test("shows the stored reply, not an ERROR, when June finished what the line dropped", async () => {
  await openChat({
    threads: [thread([])],
    speed: Number.POSITIVE_INFINITY,
    client: (fake) => ({
      ...fake,
      async *stream(threadId) {
        const events = await Array.fromAsync(fake.stream(threadId));
        yield* events.slice(0, 1);
        throw new JuneError("network", "the connection to June dropped");
      },
    }),
  });
  await type("Where is the depot?");

  pressEnter();

  await vi.waitFor(() => expect(texts()).toHaveLength(2), { timeout: 3000 });
  await vi.waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
  expect(texts()[1]).toMatch(/^JUNE./);
});

test("asks under the same key when the line dropped before June was heard from", async () => {
  const send = vi.fn(async (_id: string, _input: { idempotencyKey?: string }) => {});
  await openChat({
    threads: [thread([])],
    client: (fake) => ({
      ...fake,
      messages: { ...fake.messages, send },
      async *stream() {
        const { JuneError } = await import("../../api/errors.ts");
        yield* [];
        throw new JuneError("network", "the connection to June dropped");
      },
    }),
  });
  await type("Go.");
  pressEnter();

  await retry();

  await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(2));
  expect(send.mock.calls[1]?.[1].idempotencyKey).toBe(send.mock.calls[0]?.[1].idempotencyKey);
});

test.each([
  ["a part of the reply", [delta("We go")]],
  ["nothing of it", []],
])("shows ERROR with Retry on a replayed Turn that stored %s", async (_, replayed) => {
  const { emit, frames, stream, sent } = await sendScripted();

  await emit(meta, ...replayed, { type: "done", replayed: true, partial: true });
  await act(async () => stream.end());
  await frames.next();

  expect((await errorRow()).textContent).toContain("She was cut off before she finished.");
  await retry();
  expect(sent()).toEqual(["Go.", "Go."]);
});

test("holds Retry while June is replying to another message", async () => {
  const { emit, frames, stream, sent } = await sendScripted();
  await emit(meta, { type: "error", code: "model_unavailable", message: "The model is down." });
  await act(async () => stream.end());
  await frames.next();
  fireEvent.change(input(), { target: { value: "And then?" } });
  await act(async () => pressEnter());
  await frames.next();

  const button = screen.getByRole<HTMLButtonElement>("button", { name: "Retry" });
  fireEvent.click(button);

  expect(button.disabled).toBe(true);
  expect(sent()).toEqual(["Go.", "And then?"]);
});
