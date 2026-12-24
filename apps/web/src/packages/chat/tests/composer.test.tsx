import type { StreamEventInput } from "@june/contracts/stream";
import { streamEventSchema } from "@june/contracts/stream";
import { act, cleanup, fireEvent, screen, within } from "@testing-library/react";
import { Profiler } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { JuneClient } from "../../api/client.ts";
import { stubLayout } from "./layout.ts";
import { openChat, thread } from "./load.tsx";
import { manualFrames, manualStream } from "./stream.ts";

let restoreLayout: () => void;

beforeEach(() => {
  restoreLayout = stubLayout();
});

afterEach(() => {
  cleanup();
  restoreLayout();
  localStorage.clear();
});

const input = () => screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Message June" });
const texts = () => screen.queryAllByRole("article").map((row) => row.textContent);

async function type(text: string) {
  await screen.findByText("Nothing on the wire yet.");
  fireEvent.change(input(), { target: { value: text } });
}

const pressEnter = (options: KeyboardEventInit = {}) =>
  fireEvent.keyDown(input(), { key: "Enter", ...options });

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
  expect(texts()).toEqual([expect.stringMatching(/^YOUGet me to the east gate\./)]);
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

/** The fake, with June's side of the Turn written by the test. */
function scripted() {
  const stream = manualStream();
  let stored: readonly string[] = [];
  const client = (fake: JuneClient): JuneClient => ({
    ...fake,
    messages: {
      ...fake.messages,
      send: async (_, { text }) => {
        stored = [...stored, text];
      },
    },
    stream: stream.read,
  });
  return { client, stream, sent: () => stored };
}

const meta: StreamEventInput = {
  type: "meta",
  sessionId: "mall",
  turnId: "t1",
  traceId: "t1-trace",
};
const delta = (text: string): StreamEventInput => ({ type: "delta", text });

async function sendScripted(text = "Go.") {
  const june = scripted();
  const frames = manualFrames();
  const onRender = vi.fn();
  await openChat({
    threads: [thread([])],
    client: june.client,
    wrap: (chat) => (
      <Profiler id="chat" onRender={onRender}>
        {chat}
      </Profiler>
    ),
  });
  await type(text);
  pressEnter();
  await screen.findByText(text);
  const emit = (...events: StreamEventInput[]) =>
    act(async () => june.stream.push(...events.map((event) => streamEventSchema.parse(event))));
  return { ...june, emit, frames, onRender };
}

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
