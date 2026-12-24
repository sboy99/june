import type { Memory } from "@june/contracts/memory";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { JuneClient } from "../client.ts";
import { deferForgets, UNDO_WINDOW_MS } from "../deferred.ts";
import { JuneError } from "../errors.ts";
import { createFakeClient } from "../fake.ts";

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms);

/** A deferring client over a fake, and what reached the fake. */
function setup(fail?: JuneError) {
  const fake = createFakeClient({
    seed: {
      memories: [
        { id: "mara", content: "mara: left ankle", importance: 0.9 },
        { id: "gate", content: "gate: dusk", importance: 0.5 },
      ],
    },
  });
  const calls: string[] = [];
  const base: JuneClient = {
    ...fake,
    memory: {
      ...fake.memory,
      forget: async (id) => {
        calls.push(`forget ${id}`);
        if (fail) throw fail;
        await fake.memory.forget(id);
      },
    },
    messages: {
      ...fake.messages,
      send: async () => {
        calls.push("send");
      },
    },
  };
  const page = new EventTarget();
  return { fake, calls, page, client: deferForgets(base, { page }) };
}

const ids = async (client: JuneClient) =>
  (await client.memory.list()).map((memory) => String(memory.id));
const MARA = "mara" as Memory["id"];
const GATE = "gate" as Memory["id"];
const send = (client: JuneClient) => client.messages.send("thread" as never, { text: "hi" });

test("hides a forgotten memory at once, and deletes it after the undo window", async () => {
  const { client, fake, calls } = setup();

  const done = client.memory.forget(MARA);

  expect(await ids(client)).toEqual(["gate"]);
  await wait(UNDO_WINDOW_MS - 1);
  expect(calls).toEqual([]);
  await wait(1);
  await done;
  expect(calls).toEqual(["forget mara"]);
  expect(await ids(fake)).toEqual(["gate"]);
});

test("keeps a memory whose forget is undone inside the window", async () => {
  const { client, calls } = setup();
  const undo = new AbortController();

  const done = client.memory.forget(MARA, { signal: undo.signal });
  await wait(UNDO_WINDOW_MS - 1);
  undo.abort();
  await done;
  await wait(UNDO_WINDOW_MS);

  expect(calls).toEqual([]);
  expect(await ids(client)).toEqual(["mara", "gate"]);
});

test("sends the queued deletes before a message", async () => {
  const { client, calls } = setup();

  void client.memory.forget(MARA);
  void client.memory.forget(GATE);
  await send(client);
  await wait(UNDO_WINDOW_MS);

  expect(calls).toEqual(["forget mara", "forget gate", "send"]);
});

test("does not send a message when a queued delete fails, and shows the memory again", async () => {
  const { client, calls } = setup(new JuneError("network", "down"));

  const done = client.memory.forget(MARA).catch((error: unknown) => error);

  await expect(send(client)).rejects.toMatchObject({ kind: "network" });
  expect(await done).toMatchObject({ kind: "network" });
  expect(calls).toEqual(["forget mara"]);
  expect(await ids(client)).toEqual(["mara", "gate"]);
});

test("takes a memory that is already gone for forgotten", async () => {
  const { client } = setup(new JuneError("not_found", "memory not found"));

  const done = client.memory.forget(MARA);
  await wait(UNDO_WINDOW_MS);

  await expect(done).resolves.toBeUndefined();
});

test("sends the queued deletes as the page is left", async () => {
  const { client, calls, page } = setup();

  void client.memory.forget(MARA);
  page.dispatchEvent(new Event("pagehide"));

  expect(calls).toEqual(["forget mara"]);
});

test("deletes at once when asked to, and says when the delete goes out", async () => {
  const { client, calls } = setup();
  const onSend = vi.fn();

  void client.memory.forget(MARA, { onSend });
  expect(onSend).not.toHaveBeenCalled();
  await client.memory.forget(MARA, { now: true });

  expect(calls).toEqual(["forget mara"]);
  expect(onSend).toHaveBeenCalledTimes(1);
});
