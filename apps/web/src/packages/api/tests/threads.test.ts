import { sessionIdSchema } from "@june/contracts/ids";
import { messagePageSchema, threadPageSchema } from "@june/contracts/threads";
import { expect, test } from "vitest";
import { createFakeClient, type FakeSeed } from "../fake.ts";
import { manualClock } from "./manual-clock.ts";

const id = (value: string) => sessionIdSchema.parse(value);

const SEED: FakeSeed = {
  threads: [
    {
      id: "old",
      title: "Depot audit",
      messages: [{ role: "user", content: "How full?", createdAt: "2026-01-01T08:00:00.000Z" }],
    },
    {
      id: "new",
      title: "East gate",
      messages: [
        { role: "user", content: "first", createdAt: "2026-01-02T08:00:00.000Z" },
        { role: "assistant", content: "second", createdAt: "2026-01-02T08:01:00.000Z" },
        { role: "user", content: "third", createdAt: "2026-01-02T08:02:00.000Z" },
      ],
    },
  ],
};

test("lists seeded threads, last activity first", async () => {
  const client = createFakeClient({ seed: SEED, clock: manualClock() });

  const page = threadPageSchema.parse(await client.threads.list());

  expect(page.items.map((t) => [t.title, t.lastActivityAt])).toEqual([
    ["East gate", "2026-01-02T08:02:00.000Z"],
    ["Depot audit", "2026-01-01T08:00:00.000Z"],
  ]);
  expect(page.nextCursor).toBeNull();
});

test("pages messages newest first until the cursor is null", async () => {
  const client = createFakeClient({ seed: SEED, clock: manualClock() });

  const first = messagePageSchema.parse(await client.messages.list(id("new"), { limit: 2 }));
  const rest = await client.messages.list(id("new"), {
    limit: 2,
    cursor: first.nextCursor ?? "",
  });

  expect(first.items.map((m) => m.content)).toEqual(["third", "second"]);
  expect(rest.items.map((m) => m.content)).toEqual(["first"]);
  expect(rest.nextCursor).toBeNull();
});

test("creates an empty thread titled Untitled, listed first", async () => {
  const client = createFakeClient({ seed: SEED, clock: manualClock() });

  const { sessionId } = await client.threads.create();
  const [top] = (await client.threads.list()).items;

  expect(top).toEqual({
    id: sessionId,
    title: "Untitled",
    lastActivityAt: "2026-01-02T12:00:00.000Z",
  });
  expect((await client.messages.list(sessionId)).items).toEqual([]);
});

test("starts from the prototype's sample threads when no seed is given", async () => {
  const client = createFakeClient({ clock: manualClock() });

  const page = await client.threads.list();

  expect(page.items.map((t) => t.title)).toEqual([
    "Mall → east gate",
    "Depot cache audit and the argument about space",
    "Radio tower recon, night two",
  ]);
});

test("rejects an unknown thread as not_found", async () => {
  const client = createFakeClient({ seed: SEED });

  await expect(client.messages.list(id("nope"))).rejects.toMatchObject({ kind: "not_found" });
});

test.each([[{ limit: 0 }], [{ cursor: "nope" }]])(
  "rejects the page query %o as validation",
  async (query) => {
    const client = createFakeClient({ seed: SEED });

    await expect(client.threads.list(query)).rejects.toMatchObject({ kind: "validation" });
  },
);

test("rejects a malformed seed as validation", () => {
  expect(() => createFakeClient({ seed: { threads: [{ id: "", title: "x" }] } })).toThrowError(
    expect.objectContaining({ kind: "validation" }),
  );
});

test("titles a thread from its first message the way the server does", async () => {
  const client = createFakeClient({ seed: { threads: [] }, clock: manualClock() });
  const { sessionId } = await client.threads.create();

  await client.messages.send(sessionId, { text: `  walk\n${"a".repeat(100)}` });

  const [top] = (await client.threads.list()).items;
  expect(top?.title).toBe(`walk ${"a".repeat(74)}…`);
});

test("caps a page at 100 and gives every message a list of tool calls", async () => {
  const messages = Array.from({ length: 101 }, () => ({ role: "user" as const, content: "x" }));
  const client = createFakeClient({
    seed: { threads: [{ id: "long", title: "Long", messages }] },
  });

  const page = await client.messages.list(id("long"), { limit: 500 });

  expect(page.items).toHaveLength(100);
  expect(page.items.every((m) => m.toolCalls?.length === 0)).toBe(true);
});

test("a thread keeps its live and failed marks", async () => {
  const client = createFakeClient({
    clock: manualClock(),
    seed: {
      threads: [
        { id: "a", title: "East gate", live: true },
        { id: "b", title: "Radio tower", failed: true },
      ],
    },
  });

  const { items } = threadPageSchema.parse(await client.threads.list());

  expect(items.find((t) => t.id === "a")?.live).toBe(true);
  expect(items.find((t) => t.id === "b")?.failed).toBe(true);
});

test("seeds the rows a server does not store yet: warnings, outcomes, chords and timings", async () => {
  const client = createFakeClient({
    seed: {
      threads: [
        {
          id: "rows",
          title: "Rows",
          messages: [
            {
              role: "assistant",
              content: "Long way.",
              diff: [{ kind: "cost", text: "forty minutes" }],
              chord: "[ Em ]",
              toolCalls: [
                { tool: "route.plan", durationMs: 1400 },
                { tool: "files.delete", verdict: "deny", ok: null },
              ],
            },
            { role: "assistant", kind: "warn", content: "Choir ahead." },
          ],
        },
      ],
    },
    clock: manualClock(),
  });

  const [warn, reply] = messagePageSchema.parse(await client.messages.list(id("rows"))).items;

  expect(warn?.kind).toBe("warn");
  expect(reply).toMatchObject({
    kind: "chat",
    diff: [{ kind: "cost", text: "forty minutes" }],
    chord: "[ Em ]",
    toolCalls: [
      { verdict: "allow", ok: true, durationMs: 1400 },
      { verdict: "deny", ok: null },
    ],
  });
});
