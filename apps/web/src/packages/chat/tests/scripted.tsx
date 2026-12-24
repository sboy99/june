import { type StreamEventInput, streamEventSchema } from "@june/contracts/stream";
import { act, fireEvent, screen } from "@testing-library/react";
import { Profiler } from "react";
import { vi } from "vitest";
import type { JuneClient } from "../../api/client.ts";
import { openChat, thread } from "./load.tsx";
import { manualFrames, manualStream } from "./stream.ts";

export const input = () =>
  screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Message June" });

export async function type(text: string) {
  await screen.findByText("Nothing on the wire yet.");
  fireEvent.change(input(), { target: { value: text } });
}

export const pressEnter = (options: KeyboardEventInit = {}) =>
  fireEvent.keyDown(input(), { key: "Enter", ...options });

/** The fake, with June's side of the Turn written by the test. */
function scripted() {
  const stream = manualStream();
  let stored: readonly string[] = [];
  const cancel = vi.fn(async () => ({ cancelled: true }));
  const client = (fake: JuneClient): JuneClient => ({
    ...fake,
    messages: {
      ...fake.messages,
      send: async (_, { text }) => {
        stored = [...stored, text];
      },
    },
    stream: stream.read,
    cancel,
  });
  return { client, stream, sent: () => stored, cancel };
}

export const meta: StreamEventInput = {
  type: "meta",
  sessionId: "mall",
  turnId: "t1",
  traceId: "t1-trace",
};
/** What June ends a cancelled Turn with. */
export const cancelled: StreamEventInput = {
  type: "done",
  partial: true,
  stopReason: "cancelled",
};
export const delta = (text: string): StreamEventInput => ({ type: "delta", text });

type Options = Pick<NonNullable<Parameters<typeof openChat>[0]>, "status" | "tabs" | "threads">;

export async function sendScripted(text = "Go.", options: Options = {}) {
  const june = scripted();
  const frames = manualFrames();
  const onRender = vi.fn();
  await openChat({
    threads: [thread([])],
    ...options,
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
