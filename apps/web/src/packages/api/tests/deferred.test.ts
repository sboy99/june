import type { Memory } from "@june/contracts/memory";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { JuneClient } from "../client.ts";
import { type DeferringClient, deferForgets, UNDO_WINDOW_MS } from "../deferred.ts";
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
function setup({ fail, hang }: { fail?: JuneError; hang?: boolean } = {}) {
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
      list: (query) => fake.memory.list(query),
      forget: async (id) => {
        calls.push(`forget ${id}`);
        if (fail) throw fail;
        if (hang) await new Promise(() => {});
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
const memory = (id: string, content: string) => ({ id: id as Memory["id"], content });
const MARA = memory("mara", "Mara: left ankle");
const GATE = memory("gate", "the east gate");
const send = (client: JuneClient) => client.messages.send("thread" as never, { text: "hi" });

/** What the views are told: the names waiting, those an Undo can still call off, and those failed. */
const told = ({ forgets }: DeferringClient) => {
  const { pending, failed } = forgets.snapshot();
  return {
    pending: pending.map((forget) => forget.name),
    undoable: pending.filter((forget) => forget.undoable).map((forget) => forget.name),
    failed: failed.map((forget) => forget.name),
  };
};

test("hides a forgotten memory at once, and deletes it after the undo window", async () => {
  const { client, fake, calls } = setup();

  const over = client.forgets.forget(MARA);

  expect(await ids(client)).toEqual(["gate"]);
  expect(told(client)).toEqual({ pending: ["Mara"], undoable: ["Mara"], failed: [] });
  await wait(UNDO_WINDOW_MS - 1);
  expect(calls).toEqual([]);
  await wait(1);
  await over;
  expect(calls).toEqual(["forget mara"]);
  expect(await ids(fake)).toEqual(["gate"]);
  expect(told(client)).toEqual({ pending: [], undoable: [], failed: [] });
  expect(client.forgets.snapshot().hidden.has(MARA.id)).toBe(true);
});

test("names a memory without a key by what it holds", () => {
  const { client } = setup();

  void client.forgets.forget(GATE);

  expect(told(client).pending).toEqual(["the east gate"]);
});

test("keeps a memory whose forget is undone inside the window", async () => {
  const { client, calls } = setup();

  const over = client.forgets.forget(MARA);
  await wait(UNDO_WINDOW_MS - 1);
  client.forgets.undo(MARA.id);
  client.forgets.undo(MARA.id);
  await over;
  await wait(UNDO_WINDOW_MS);

  expect(calls).toEqual([]);
  expect(told(client).pending).toEqual([]);
  expect(await ids(client)).toEqual(["mara", "gate"]);
});

test("deletes once, however often a memory is forgotten", async () => {
  const { client, calls } = setup();

  void client.forgets.forget(MARA);
  await wait(UNDO_WINDOW_MS - 1);
  void client.forgets.forget(MARA);
  expect(told(client).pending).toEqual(["Mara"]);
  await wait(1);

  expect(calls).toEqual(["forget mara"]);
});

test("has no Undo for a delete that is on its way", async () => {
  const { client, calls } = setup({ hang: true });

  void client.forgets.forget(MARA);
  await wait(UNDO_WINDOW_MS);
  client.forgets.undo(MARA.id);

  expect(calls).toEqual(["forget mara"]);
  expect(told(client)).toEqual({ pending: ["Mara"], undoable: [], failed: [] });
  expect(await ids(client)).toEqual(["gate"]);
});

test("sends the queued deletes before a message", async () => {
  const { client, calls } = setup();

  void client.forgets.forget(MARA);
  void client.forgets.forget(GATE);
  await send(client);
  await wait(UNDO_WINDOW_MS);

  expect(calls).toEqual(["forget mara", "forget gate", "send"]);
});

test("does not send a message when a queued delete fails, and shows the memory again", async () => {
  const { client, calls } = setup({ fail: new JuneError("network", "down") });

  const over = client.forgets.forget(MARA);

  await expect(send(client)).rejects.toMatchObject({ kind: "network" });
  await over;
  expect(calls).toEqual(["forget mara"]);
  expect(told(client)).toEqual({ pending: [], undoable: [], failed: ["Mara"] });
  expect(await ids(client)).toEqual(["mara", "gate"]);
});

test("says a forget failed until it is dismissed, or the memory forgotten again", async () => {
  const { client } = setup({ fail: new JuneError("network", "down") });
  void client.forgets.forget(MARA);
  void client.forgets.forget(GATE);
  await wait(UNDO_WINDOW_MS);
  expect(told(client).failed).toEqual(["Mara", "the east gate"]);

  client.forgets.dismiss(GATE.id);
  void client.forgets.forget(MARA);

  expect(told(client)).toEqual({ pending: ["Mara"], undoable: ["Mara"], failed: [] });
});

test("takes a memory that is already gone for forgotten", async () => {
  const { client } = setup({ fail: new JuneError("not_found", "memory not found") });

  const over = client.forgets.forget(MARA);
  await wait(UNDO_WINDOW_MS);
  await over;

  expect(told(client).failed).toEqual([]);
  expect(client.forgets.snapshot().hidden.has(MARA.id)).toBe(true);
});

test("sends the queued deletes as the page is left", async () => {
  const { client, calls, page } = setup();

  void client.forgets.forget(MARA);
  page.dispatchEvent(new Event("pagehide"));

  expect(calls).toEqual(["forget mara"]);
});

test("settles a key by deleting at once what waits under it", async () => {
  const { client, calls } = setup();
  void client.forgets.forget(MARA);
  void client.forgets.forget(GATE);

  await client.forgets.settle("mara");

  expect(calls).toEqual(["forget mara"]);
  expect(told(client).pending).toEqual(["the east gate"]);
});

test("settles a key however it is cased", async () => {
  const { client, calls } = setup();
  void client.forgets.forget(MARA);

  await client.forgets.settle("MARA");

  expect(calls).toEqual(["forget mara"]);
});

test("does not settle a key whose delete fails", async () => {
  const { client } = setup({ fail: new JuneError("network", "down") });
  void client.forgets.forget(MARA);

  await expect(client.forgets.settle("mara")).rejects.toMatchObject({ kind: "network" });
});

test("leaves a memory out of a list that was on its way while it was deleted", async () => {
  const { client, fake } = setup();
  const stale = await fake.memory.list();
  const answer = Promise.withResolvers<typeof stale>();
  vi.spyOn(fake.memory, "list").mockReturnValue(answer.promise);

  const listed = ids(client);
  void client.forgets.forget(MARA);
  await wait(UNDO_WINDOW_MS);
  answer.resolve(stale);

  expect(await listed).toEqual(["gate"]);
});

test("tells its subscribers of each change, until they leave", () => {
  const { client } = setup();
  const listener = vi.fn();
  const leave = client.forgets.subscribe(listener);

  void client.forgets.forget(MARA);
  leave();
  client.forgets.undo(MARA.id);

  expect(listener).toHaveBeenCalledTimes(1);
});
