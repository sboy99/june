import {
  type ForgetAllResponse,
  forgetAllResponseSchema,
  type Memory,
  type MemoryCreateRequest,
  type MemoryListQuery,
  memoryCreateRequestSchema,
  memorySchema,
} from "@june/contracts/memory";
import { JuneError } from "../errors.ts";
import { check, looksSecret } from "./check.ts";
import { type Collection, createCollection } from "./collection.ts";
import type { SeedMemory } from "./seed.ts";

const TAUGHT_IMPORTANCE = 0.6;
const REPEATED_IMPORTANCE_STEP = 0.1;

export interface MemoryDeps {
  readonly onChange?: () => void;
  readonly now: () => number;
  readonly nextId: (kind: string) => string;
}

/** A memory's key is what stands before the colon of its content. */
export const keyOf = (content: string): string => content.split(":")[0]?.trim().toLowerCase() ?? "";

const refuseSecret = (content: string) => {
  if (looksSecret(content)) {
    throw new JuneError("validation", "June doesn't keep secrets.", { status: 422 });
  }
};

function seedMemory(seed: SeedMemory, now: number): Memory {
  const memory = {
    id: seed.id,
    kind: seed.kind ?? "semantic",
    content: seed.content,
    importance: seed.importance ?? TAUGHT_IMPORTANCE,
    createdAt: seed.createdAt ?? new Date(now).toISOString(),
    expiresAt: null,
  };
  return check(memorySchema, memory, "invalid seed");
}

function createWriter(records: Collection<Memory>, { now, nextId }: MemoryDeps) {
  const create = (input: MemoryCreateRequest): Memory => {
    const request = check(memoryCreateRequestSchema, input, "invalid memory");
    refuseSecret(request.content);
    const memory = check(
      memorySchema,
      {
        id: nextId("memory"),
        importance: TAUGHT_IMPORTANCE,
        ...request,
        createdAt: new Date(now()).toISOString(),
        expiresAt: null,
      },
      "invalid memory",
    );
    records.add(memory);
    return memory;
  };

  /** Adds what June was told, or updates the memory that has the same key. */
  const remember = (content: string): void => {
    const known = records.list().find((memory) => keyOf(memory.content) === keyOf(content));
    if (!known) {
      create({ kind: "semantic", content });
      return;
    }
    records.replace({
      ...known,
      content,
      importance: Math.min(1, known.importance + REPEATED_IMPORTANCE_STEP),
      createdAt: new Date(now()).toISOString(),
    });
  };

  return { create, remember };
}

function memoryClient(records: Collection<Memory>, create: (input: MemoryCreateRequest) => Memory) {
  return {
    list: async ({ kind }: MemoryListQuery = {}): Promise<Memory[]> =>
      records
        .list()
        .filter((memory) => !kind || memory.kind === kind)
        .toSorted(
          (a, b) =>
            b.importance - a.importance || Date.parse(b.createdAt) - Date.parse(a.createdAt),
        ),
    create: async (input: MemoryCreateRequest) => create(input),
    restore: async (memory: Memory): Promise<Memory> => {
      const original = check(memorySchema, memory, "invalid memory");
      refuseSecret(original.content);
      if (records.find(original.id)) records.replace(original);
      else records.add(original);
      return original;
    },
    forget: async (id: Memory["id"]): Promise<void> => records.remove(id),
    forgetAll: async (): Promise<ForgetAllResponse> => {
      const memoriesRemoved = records.list().length;
      records.clear();
      return forgetAllResponseSchema.parse({
        memoriesRemoved,
        feedbackRemoved: 0,
        affectRemoved: false,
        skillsForgetQueued: true,
      });
    },
  };
}

export function createMemories(seeds: readonly SeedMemory[], deps: MemoryDeps) {
  const records: Collection<Memory> = createCollection(
    seeds.map((seed) => seedMemory(seed, deps.now())),
    "memory",
    deps.onChange,
  );
  const { create, remember } = createWriter(records, deps);

  return {
    all: records.list,
    remember,
    /** Forgets whichever of these are still there. */
    drop(ids: readonly string[]): void {
      for (const id of ids) if (records.find(id)) records.remove(id);
    },
    client: memoryClient(records, create),
  };
}
