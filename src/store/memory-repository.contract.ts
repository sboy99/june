import { expect, test } from "bun:test";

import type { EmbeddingVersion, IMemoryRepository, Memory, MemoryOpRecord } from "@june/core";

export const V3: EmbeddingVersion = { model: "fake", dim: 3 };
const V3_NEXT: EmbeddingVersion = { model: "fake-next", dim: 3 };
const NOW = "2026-06-01T00:00:00.000Z";

export const memoryRecord = (overrides: Partial<Memory> = {}): Memory => ({
  id: "m1",
  userId: "local",
  kind: "semantic",
  content: "the user likes green tea",
  importance: 0.5,
  confidence: 0.9,
  provenance: { source: "extraction", turnId: "turn1", traceId: "t1" },
  supersededBy: null,
  createdAt: "2026-01-01T00:00:00.000Z",
  expiresAt: null,
  lastRecalledAt: null,
  ...overrides,
});

export const memoryOpRecord = (overrides: Partial<MemoryOpRecord> = {}): MemoryOpRecord => ({
  id: "op1",
  userId: "local",
  memoryId: "m1",
  op: "add",
  verdict: "written",
  reason: null,
  source: "extraction",
  contentHash: "abc123",
  traceId: "t1",
  opKey: null,
  createdAt: "2026-01-01T00:00:00.000Z",
  ...overrides,
});

const vec = (...values: number[]): Float32Array => new Float32Array(values);
const at = (version: EmbeddingVersion, ...values: number[]) => ({
  version,
  embedding: vec(...values),
});
const ids = (memories: readonly Memory[]): string[] => memories.map((m) => m.id);

/** Behaviour every memory repository must have. */
export function describeMemoryRepository(
  name: string,
  create: () => Promise<IMemoryRepository>,
): void {
  test(`${name}: a stored memory is found for its owner with its provenance, never for another user`, async () => {
    const repo = await create();
    await repo.insertWithVectors(
      memoryRecord({ provenance: { source: "user", turnId: null, traceId: "t9" } }),
      [at(V3, 1, 0, 0)],
    );

    expect(await repo.findById("local", "m1")).toEqual(
      memoryRecord({ provenance: { source: "user", turnId: null, traceId: "t9" } }),
    );
    expect(await repo.findById("other", "m1")).toBeNull();
  });

  test(`${name}: a vector of the wrong dimension is rejected`, async () => {
    const repo = await create();

    await expect(repo.insertWithVectors(memoryRecord(), [at(V3, 1, 0)])).rejects.toThrow();
    expect(await repo.findById("local", "m1")).toBeNull();
  });

  test(`${name}: markRecalled stamps last_recalled_at on the owner's rows only and leaves Importance alone`, async () => {
    const repo = await create();
    await repo.insertWithVectors(memoryRecord({ id: "m1" }), []);
    await repo.insertWithVectors(memoryRecord({ id: "m2" }), []);
    await repo.insertWithVectors(memoryRecord({ id: "x1", userId: "other" }), []);

    await repo.markRecalled("local", ["m1", "x1"], "2026-06-02T00:00:00.000Z");

    expect(await repo.findById("local", "m1")).toEqual(
      memoryRecord({ id: "m1", lastRecalledAt: "2026-06-02T00:00:00.000Z" }),
    );
    expect((await repo.findById("local", "m2"))?.lastRecalledAt).toBeNull();
    expect((await repo.findById("other", "x1"))?.lastRecalledAt).toBeNull();
  });

  test(`${name}: markRecalled with no ids does nothing`, async () => {
    const repo = await create();
    await repo.insertWithVectors(memoryRecord(), []);

    await repo.markRecalled("local", [], "2026-06-02T00:00:00.000Z");

    expect((await repo.findById("local", "m1"))?.lastRecalledAt).toBeNull();
  });

  test(`${name}: vector search returns the user's memories of that version, nearest first`, async () => {
    const repo = await create();
    await repo.insertWithVectors(memoryRecord({ id: "far" }), [at(V3, 0, 0, 1)]);
    await repo.insertWithVectors(memoryRecord({ id: "near" }), [at(V3, 1, 0.1, 0)]);
    await repo.insertWithVectors(memoryRecord({ id: "mid" }), [at(V3, 0.5, 0.5, 0)]);
    await repo.insertWithVectors(memoryRecord({ id: "theirs", userId: "other" }), [
      at(V3, 1, 0, 0),
    ]);
    await repo.insertWithVectors(memoryRecord({ id: "other-version" }), [at(V3_NEXT, 1, 0, 0)]);

    expect(ids(await repo.vectorSearch("local", vec(1, 0, 0), V3, 10, NOW))).toEqual([
      "near",
      "mid",
      "far",
    ]);
    expect(ids(await repo.vectorSearch("local", vec(1, 0, 0), V3, 2, NOW))).toEqual([
      "near",
      "mid",
    ]);
  });

  test(`${name}: vector search skips superseded and expired memories`, async () => {
    const repo = await create();
    await repo.insertWithVectors(memoryRecord({ id: "old" }), [at(V3, 1, 0, 0)]);
    await repo.insertWithVectors(memoryRecord({ id: "new" }), [at(V3, 0.9, 0.1, 0)]);
    await repo.markSuperseded("local", "old", "new");
    await repo.insertWithVectors(
      memoryRecord({ id: "expired", expiresAt: "2026-05-01T00:00:00.000Z" }),
      [at(V3, 1, 0, 0)],
    );
    await repo.insertWithVectors(
      memoryRecord({ id: "later", expiresAt: "2026-07-01T00:00:00.000Z" }),
      [at(V3, 0, 1, 0)],
    );

    expect(ids(await repo.vectorSearch("local", vec(1, 0, 0), V3, 10, NOW))).toEqual([
      "new",
      "later",
    ]);
  });

  test(`${name}: keyword search matches any word, best match first, for the user only`, async () => {
    const repo = await create();
    await repo.insertWithVectors(
      memoryRecord({ id: "both", content: "The user likes green tea" }),
      [],
    );
    await repo.insertWithVectors(
      memoryRecord({ id: "one", content: "The user drinks black tea" }),
      [],
    );
    await repo.insertWithVectors(
      memoryRecord({ id: "none", content: "The user owns a bicycle" }),
      [],
    );
    await repo.insertWithVectors(
      memoryRecord({ id: "theirs", userId: "other", content: "green tea lover" }),
      [],
    );

    expect(ids(await repo.keywordSearch("local", "Green? (tea)", 10, NOW))).toEqual([
      "both",
      "one",
    ]);
    expect(ids(await repo.keywordSearch("local", "green tea", 1, NOW))).toEqual(["both"]);
  });

  test(`${name}: keyword search skips superseded and expired memories and ignores punctuation-only text`, async () => {
    const repo = await create();
    await repo.insertWithVectors(memoryRecord({ id: "old", content: "lives in Paris" }), []);
    await repo.insertWithVectors(memoryRecord({ id: "new", content: "lives in Berlin" }), []);
    await repo.markSuperseded("local", "old", "new");
    await repo.insertWithVectors(
      memoryRecord({
        id: "expired",
        content: "lives in Rome",
        expiresAt: "2026-05-01T00:00:00.000Z",
      }),
      [],
    );

    expect(ids(await repo.keywordSearch("local", "lives", 10, NOW))).toEqual(["new"]);
    expect(await repo.keywordSearch("local", '?! "* ()', 10, NOW)).toEqual([]);
  });

  test(`${name}: superseding links the old memory and only works for its owner`, async () => {
    const repo = await create();
    await repo.insertWithVectors(memoryRecord({ id: "old" }), []);
    await repo.insertWithVectors(memoryRecord({ id: "new" }), []);

    expect(await repo.markSuperseded("other", "old", "new")).toBe(false);
    expect((await repo.findById("local", "old"))?.supersededBy).toBeNull();
    expect(await repo.markSuperseded("local", "old", "new")).toBe(true);
    expect((await repo.findById("local", "old"))?.supersededBy).toBe("new");
  });

  test(`${name}: a hard delete removes the memory from every lookup, and only for its owner`, async () => {
    const repo = await create();
    await repo.insertWithVectors(memoryRecord({ id: "m1" }), [
      at(V3, 1, 0, 0),
      at(V3_NEXT, 1, 0, 0),
    ]);

    expect(await repo.hardDelete("other", "m1")).toBe(false);
    expect(await repo.findById("local", "m1")).not.toBeNull();
    expect(await repo.hardDelete("local", "m1")).toBe(true);

    expect(await repo.findById("local", "m1")).toBeNull();
    expect(await repo.vectorSearch("local", vec(1, 0, 0), V3, 10, NOW)).toEqual([]);
    expect(await repo.vectorSearch("local", vec(1, 0, 0), V3_NEXT, 10, NOW)).toEqual([]);
    expect(await repo.keywordSearch("local", "green tea", 10, NOW)).toEqual([]);
    expect(await repo.hardDelete("local", "m1")).toBe(false);
  });

  test(`${name}: listLive returns the user's live memories newest first, optionally by kind`, async () => {
    const repo = await create();
    await repo.insertWithVectors(
      memoryRecord({ id: "a", createdAt: "2026-01-01T00:00:00.000Z" }),
      [],
    );
    await repo.insertWithVectors(
      memoryRecord({ id: "b", kind: "episodic", createdAt: "2026-01-03T00:00:00.000Z" }),
      [],
    );
    await repo.insertWithVectors(
      memoryRecord({ id: "c", createdAt: "2026-01-02T00:00:00.000Z" }),
      [],
    );
    await repo.insertWithVectors(
      memoryRecord({ id: "expired", expiresAt: "2026-05-01T00:00:00.000Z" }),
      [],
    );
    await repo.insertWithVectors(memoryRecord({ id: "theirs", userId: "other" }), []);
    await repo.markSuperseded("local", "a", "c");

    expect(ids(await repo.listLive("local", NOW))).toEqual(["b", "c"]);
    expect(ids(await repo.listLive("local", NOW, "semantic"))).toEqual(["c"]);
  });

  test(`${name}: listExpired returns the user's not-superseded Memories whose expiry has passed, oldest expiry first`, async () => {
    const repo = await create();
    await repo.insertWithVectors(
      memoryRecord({ id: "late", expiresAt: "2026-05-02T00:00:00.000Z" }),
      [],
    );
    await repo.insertWithVectors(
      memoryRecord({ id: "early", expiresAt: "2026-05-01T00:00:00.000Z" }),
      [],
    );
    await repo.insertWithVectors(
      memoryRecord({ id: "future", expiresAt: "2026-07-01T00:00:00.000Z" }),
      [],
    );
    await repo.insertWithVectors(memoryRecord({ id: "forever" }), []);
    await repo.insertWithVectors(
      memoryRecord({ id: "replaced", expiresAt: "2026-05-01T00:00:00.000Z" }),
      [],
    );
    await repo.insertWithVectors(
      memoryRecord({ id: "theirs", userId: "other", expiresAt: "2026-05-01T00:00:00.000Z" }),
      [],
    );
    await repo.markSuperseded("local", "replaced", "forever");

    expect(ids(await repo.listExpired("local", NOW))).toEqual(["early", "late"]);
  });

  test(`${name}: listLiveWithVectors pairs the user's live Memories with their vector of that version`, async () => {
    const repo = await create();
    await repo.insertWithVectors(memoryRecord({ id: "a", createdAt: "2026-01-01T00:00:00.000Z" }), [
      at(V3, 1, 0, 0),
    ]);
    await repo.insertWithVectors(memoryRecord({ id: "b", createdAt: "2026-01-02T00:00:00.000Z" }), [
      at(V3, 0, 1, 0),
    ]);
    await repo.insertWithVectors(memoryRecord({ id: "no-vector" }), [at(V3_NEXT, 0, 0, 1)]);
    await repo.insertWithVectors(
      memoryRecord({ id: "expired", expiresAt: "2026-05-01T00:00:00.000Z" }),
      [at(V3, 1, 0, 0)],
    );
    await repo.insertWithVectors(memoryRecord({ id: "theirs", userId: "other" }), [
      at(V3, 1, 0, 0),
    ]);

    const rows = await repo.listLiveWithVectors("local", NOW, V3);

    expect(rows.map((r) => r.memory.id).sort()).toEqual(["a", "b"]);
    expect(Array.from(rows.find((r) => r.memory.id === "b")!.embedding)).toEqual([0, 1, 0]);
  });

  test(`${name}: listMissingVectors finds not-superseded memories of any user lacking that version`, async () => {
    const repo = await create();
    await repo.insertWithVectors(memoryRecord({ id: "has" }), [at(V3_NEXT, 1, 0, 0)]);
    await repo.insertWithVectors(memoryRecord({ id: "lacks" }), [at(V3, 1, 0, 0)]);
    await repo.insertWithVectors(memoryRecord({ id: "theirs", userId: "other" }), []);
    await repo.insertWithVectors(memoryRecord({ id: "replaced" }), []);
    await repo.markSuperseded("local", "replaced", "lacks");

    expect(ids(await repo.listMissingVectors(V3_NEXT, 10)).sort()).toEqual(["lacks", "theirs"]);
    expect(await repo.listMissingVectors(V3_NEXT, 1)).toHaveLength(1);
  });

  test(`${name}: putVector adds or replaces a vector for the owner only`, async () => {
    const repo = await create();
    await repo.insertWithVectors(memoryRecord({ id: "m1" }), []);
    await repo.insertWithVectors(memoryRecord({ id: "m2" }), [at(V3, 0, 1, 0)]);

    expect(await repo.putVector("other", "m1", at(V3, 1, 0, 0))).toBe(false);
    expect(await repo.putVector("local", "m1", at(V3, 0, 0, 1))).toBe(true);
    expect(await repo.putVector("local", "m1", at(V3, 1, 0, 0))).toBe(true);

    expect(ids(await repo.vectorSearch("local", vec(1, 0, 0), V3, 10, NOW))).toEqual(["m1", "m2"]);
    expect(await repo.listMissingVectors(V3, 10)).toEqual([]);
  });

  test(`${name}: insertWithVectors drops the guarded version's vector once it is inactive`, async () => {
    const repo = await create();
    const guarded = { onlyWhileActive: V3 };
    await repo.setActiveVersion(V3);
    await repo.insertWithVectors(memoryRecord({ id: "kept" }), [at(V3, 1, 0, 0)], guarded);
    expect(await repo.listMissingVectors(V3, 10)).toEqual([]);

    await repo.setActiveVersion(V3_NEXT);
    const vectors = [at(V3, 1, 0, 0), at(V3_NEXT, 0, 1, 0)];
    await repo.insertWithVectors(memoryRecord({ id: "late" }), vectors, guarded);

    expect((await repo.listMissingVectors(V3, 10)).map((m) => m.id)).toEqual(["late"]);
    expect((await repo.listMissingVectors(V3_NEXT, 10)).map((m) => m.id)).toEqual(["kept"]);
  });

  test(`${name}: putActiveVector writes only a vector of the active version, for the owner`, async () => {
    const repo = await create();
    await repo.insertWithVectors(memoryRecord({ id: "m1" }), []);

    expect(await repo.putActiveVector("local", "m1", at(V3, 1, 0, 0))).toBe(false);
    await repo.setActiveVersion(V3);
    expect(await repo.putActiveVector("local", "m1", at(V3_NEXT, 1, 0, 0))).toBe(false);
    expect(await repo.putActiveVector("other", "m1", at(V3, 1, 0, 0))).toBe(false);
    expect(await repo.listMissingVectors(V3, 10)).toHaveLength(1);
    expect(await repo.listMissingVectors(V3_NEXT, 10)).toHaveLength(1);

    expect(await repo.putActiveVector("local", "m1", at(V3, 1, 0, 0))).toBe(true);
    expect(await repo.listMissingVectors(V3, 10)).toEqual([]);
  });

  test(`${name}: deleteVectorsExcept keeps only the vectors of the kept version`, async () => {
    const repo = await create();
    const V4: EmbeddingVersion = { model: "fake-other", dim: 4 };
    await repo.insertWithVectors(memoryRecord({ id: "m1" }), [
      at(V3, 1, 0, 0),
      at(V3_NEXT, 1, 0, 0),
      at(V4, 1, 0, 0, 0),
    ]);

    await repo.deleteVectorsExcept(V3_NEXT);

    expect(await repo.vectorSearch("local", vec(1, 0, 0), V3, 10, NOW)).toEqual([]);
    expect(await repo.vectorSearch("local", vec(1, 0, 0, 0), V4, 10, NOW)).toEqual([]);
    expect(ids(await repo.vectorSearch("local", vec(1, 0, 0), V3_NEXT, 10, NOW))).toEqual(["m1"]);
    expect(await repo.findById("local", "m1")).not.toBeNull();
  });

  test(`${name}: a hard delete also removes every Memory the target superseded, transitively, for its owner only`, async () => {
    const repo = await create();
    await repo.insertWithVectors(memoryRecord({ id: "v1", content: "green tea" }), [
      at(V3, 1, 0, 0),
    ]);
    await repo.insertWithVectors(
      memoryRecord({ id: "v2", content: "black tea" }),
      [at(V3, 1, 0, 0)],
      { supersedes: "v1" },
    );
    await repo.insertWithVectors(
      memoryRecord({ id: "v3", content: "oolong tea" }),
      [at(V3, 1, 0, 0)],
      { supersedes: "v2" },
    );
    await repo.insertWithVectors(
      memoryRecord({ id: "theirs", userId: "other", content: "green tea" }),
      [at(V3, 1, 0, 0)],
    );

    expect(await repo.hardDelete("local", "v3")).toBe(true);

    for (const id of ["v1", "v2", "v3"]) expect(await repo.findById("local", id)).toBeNull();
    expect(await repo.findById("other", "theirs")).not.toBeNull();
    expect(await repo.keywordSearch("local", "tea", 10, NOW)).toEqual([]);
    expect(
      await repo.vectorSearch("local", vec(1, 0, 0), V3, 10, "2000-01-01T00:00:00.000Z"),
    ).toEqual([]);
    expect(await repo.listMissingVectors(V3_NEXT, 10)).toHaveLength(1);
  });

  test(`${name}: an insert with an op links the old row and records the op in one step, or does neither`, async () => {
    const repo = await create();
    await repo.insertWithVectors(memoryRecord({ id: "old" }), []);
    await repo.insertWithVectors(memoryRecord({ id: "new" }), [], {
      supersedes: "old",
      op: memoryOpRecord({ id: "opA", memoryId: "new", opKey: "k1" }),
    });
    expect((await repo.findById("local", "old"))?.supersededBy).toBe("new");

    await expect(
      repo.insertWithVectors(memoryRecord({ id: "dup" }), [], {
        op: memoryOpRecord({ id: "opB", opKey: "k1" }),
      }),
    ).rejects.toThrow();

    expect(await repo.findById("local", "dup")).toBeNull();
    expect((await repo.listOpsByTrace("local", "t1")).map((o) => o.id)).toEqual(["opA"]);
  });

  test(`${name}: a hard delete with an op records it in the same step, or deletes nothing`, async () => {
    const repo = await create();
    await repo.insertWithVectors(memoryRecord({ id: "m1" }), [], {
      op: memoryOpRecord({ id: "opA", opKey: "k1" }),
    });

    await expect(
      repo.hardDelete("local", "m1", memoryOpRecord({ id: "opB", opKey: "k1" })),
    ).rejects.toThrow();
    expect(await repo.findById("local", "m1")).not.toBeNull();

    expect(
      await repo.hardDelete(
        "local",
        "m1",
        memoryOpRecord({ id: "opC", opKey: "k2", op: "forget", verdict: "forgotten" }),
      ),
    ).toBe(true);
    expect((await repo.listOpsByTrace("local", "t1")).map((o) => o.id)).toEqual(["opA", "opC"]);
  });

  test(`${name}: the active Embedding version starts empty and can be switched`, async () => {
    const repo = await create();

    expect(await repo.getActiveVersion()).toBeNull();
    await repo.setActiveVersion(V3);
    await repo.setActiveVersion(V3_NEXT);
    expect(await repo.getActiveVersion()).toEqual(V3_NEXT);
  });

  test(`${name}: memory ops list by user and trace in append order`, async () => {
    const repo = await create();
    await repo.appendOp(memoryOpRecord({ id: "op1" }));
    await repo.appendOp(
      memoryOpRecord({
        id: "op2",
        memoryId: null,
        verdict: "denied",
        reason: "secret",
        contentHash: null,
      }),
    );
    await repo.appendOp(memoryOpRecord({ id: "op3", traceId: "t2" }));
    await repo.appendOp(memoryOpRecord({ id: "op4", userId: "other" }));

    expect(await repo.listOpsByTrace("local", "t1")).toEqual([
      memoryOpRecord({ id: "op1" }),
      memoryOpRecord({
        id: "op2",
        memoryId: null,
        verdict: "denied",
        reason: "secret",
        contentHash: null,
      }),
    ]);
    expect(await repo.listOpsByTrace("other", "t2")).toEqual([]);
  });

  test(`${name}: a user's whole history lists, including superseded Memories, and its ops delete, for that user only`, async () => {
    const repo = await create();
    await repo.insertWithVectors(memoryRecord({ id: "old" }), []);
    await repo.insertWithVectors(memoryRecord({ id: "new" }), [], { supersedes: "old" });
    await repo.insertWithVectors(memoryRecord({ id: "theirs", userId: "other" }), []);
    await repo.appendOp(memoryOpRecord({ id: "op1" }));
    await repo.appendOp(memoryOpRecord({ id: "op2", userId: "other" }));

    expect((await repo.listAll("local")).map((m) => m.id).sort()).toEqual(["new", "old"]);
    expect((await repo.listOps("local")).map((o) => o.id)).toEqual(["op1"]);
    expect(await repo.deleteOps("local")).toBe(1);

    expect(await repo.listOps("local")).toEqual([]);
    expect((await repo.listOps("other")).map((o) => o.id)).toEqual(["op2"]);
  });
}
