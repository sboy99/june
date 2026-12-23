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

test("forgets a memory, and restores it with the same id", async () => {
  const client = fake();
  const [mara] = await client.memory.list();
  if (!mara) throw new Error("no memory");

  await client.memory.forget(mara.id);
  const after = await ids(client);
  await client.memory.restore(mara);

  expect(after).toEqual(["gate", "depot"]);
  expect((await client.memory.list())[0]).toEqual(mara);
  await client.memory.forget(mara.id);
  await expect(client.memory.forget(mara.id)).rejects.toMatchObject({ kind: "not_found" });
});

test("teaches a memory, and refuses a secret", async () => {
  const client = fake();

  const taught = await client.memory.create({ content: "tap: works mornings", kind: "semantic" });

  expect(taught).toMatchObject({ content: "tap: works mornings", importance: 0.6 });
  expect(await ids(client)).toContain(taught.id);
  await expect(
    client.memory.create({ content: "door code password is 4411", kind: "semantic" }),
  ).rejects.toMatchObject({ kind: "validation" });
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
