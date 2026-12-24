import { memoryListSchema } from "@june/contracts/memory";
import { expect, test } from "vitest";
import { createFakeClient, type FakeSeed } from "../fake.ts";
import { manualClock } from "./manual-clock.ts";

const SEED: FakeSeed = {
  threads: [],
  memories: [
    { id: "gate", content: "east gate: opens at dusk", importance: 0.5 },
    { id: "mara", content: "mara: left ankle", importance: 0.9 },
    { id: "depot", content: "depot cache: 3 routes", kind: "episodic", importance: 0.3 },
  ],
};

const fake = (seed: FakeSeed = SEED) => createFakeClient({ seed, clock: manualClock() });
const ids = async (client: ReturnType<typeof fake>) =>
  (await client.memory.list()).map((m) => String(m.id));

test("lists seeded memories by importance, and filters by kind", async () => {
  const client = fake();

  const all = memoryListSchema.parse(await client.memory.list());
  const episodic = await client.memory.list({ kind: "episodic" });

  expect(all.map((m) => m.id)).toEqual(["mara", "gate", "depot"]);
  expect(episodic.map((m) => m.id)).toEqual(["depot"]);
});

test("forgets a memory for good, once", async () => {
  const client = fake();
  const [mara] = await client.memory.list();
  if (!mara) throw new Error("no memory");

  await client.memory.forget(mara.id);

  expect(await ids(client)).toEqual(["gate", "depot"]);
  await expect(client.memory.forget(mara.id)).rejects.toMatchObject({ kind: "not_found" });
});

test("supersedes a memory: a new id, the importance kept", async () => {
  const client = fake();
  const [mara] = await client.memory.list();
  if (!mara) throw new Error("no memory");

  const next = await client.memory.supersede(mara.id, {
    kind: "semantic",
    content: "mara: healed",
  });

  expect(next).toMatchObject({ content: "mara: healed", importance: 0.9 });
  expect(next.id).not.toBe(mara.id);
  expect(await ids(client)).toEqual([next.id, "gate", "depot"]);
  await expect(
    client.memory.supersede(mara.id, { kind: "semantic", content: "mara: gone" }),
  ).rejects.toMatchObject({ kind: "not_found" });
});

test.each(["door code password is 4411", "visa: 4111 1111 1111 1111", "key: sk-abc123def456"])(
  "refuses to keep %j",
  async (content) => {
    const client = fake();

    await expect(client.memory.create({ content, kind: "semantic" })).rejects.toMatchObject({
      kind: "validation",
    });
    await expect(
      client.memory.supersede((await client.memory.list())[0]?.id as never, {
        content,
        kind: "semantic",
      }),
    ).rejects.toMatchObject({ kind: "validation" });
    expect(await ids(client)).toEqual(["mara", "gate", "depot"]);
  },
);

test("teaches a memory", async () => {
  const client = fake();

  const taught = await client.memory.create({ content: "tap: works mornings", kind: "semantic" });

  expect(taught).toMatchObject({ content: "tap: works mornings", importance: 0.6 });
  expect(await ids(client)).toContain(taught.id);
});

test("takes a task for no key", async () => {
  await expect(
    fake().memory.create({ content: "task-1: sweep the depot", kind: "semantic" }),
  ).resolves.toBeDefined();
});

test("forgets everything and says how much", async () => {
  const client = fake();

  const gone = await client.memory.forgetAll();

  expect(gone).toMatchObject({ memoriesRemoved: 3, skillsForgetQueued: true });
  expect(await client.memory.list()).toEqual([]);
});

test("has the prototype's memories when none are seeded", async () => {
  const client = fake({});

  expect((await client.memory.list())[0]?.content).toBe("mara: left ankle, day 3");
});
