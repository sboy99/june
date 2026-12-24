import {
  type ForgetAllResponse,
  forgetAllResponseSchema,
  type Memory,
  type MemoryCreateRequest,
  type MemoryListQuery,
  type MemorySupersedeRequest,
  memoryCreateRequestSchema,
  memorySchema,
  memorySupersedeRequestSchema,
} from "@june/contracts/memory";
import { isPrivateText } from "@june/contracts/private-text";
import { JuneError } from "../errors.ts";
import { keyValue } from "../key-value.ts";
import { check } from "./check.ts";
import { type Collection, createCollection } from "./collection.ts";
import { byImportance } from "./memory-order.ts";
import type { SeedMemory } from "./seed.ts";

const TAUGHT_IMPORTANCE = 0.6;
const REPEATED_IMPORTANCE_STEP = 0.1;

export interface MemoryDeps {
  readonly onChange?: () => void;
  readonly now: () => number;
  readonly nextId: (kind: string) => string;
}

/** What a memory is known by: its key, or all of it when it has none. */
export const keyOf = (content: string): string =>
  (keyValue(content).key || content).trim().toLowerCase();

const refusePrivate = (content: string) => {
  if (isPrivateText(content)) {
    throw new JuneError("validation", "June doesn't keep secrets or personal details.", {
      status: 422,
    });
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
    refusePrivate(request.content);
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

  const supersede = (id: Memory["id"], input: MemorySupersedeRequest): Memory => {
    const request = check(memorySupersedeRequestSchema, input, "invalid memory");
    refusePrivate(request.content);
    const { importance } = records.get(id);
    const next = create({ importance, ...request });
    records.remove(id);
    return next;
  };

  /** Adds what June was told, or replaces the text of the memory that has the same key. */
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

  return { create, supersede, remember };
}

type Writer = ReturnType<typeof createWriter>;

function memoryClient(records: Collection<Memory>, { create, supersede }: Writer) {
  return {
    list: async ({ kind }: MemoryListQuery = {}): Promise<Memory[]> =>
      byImportance(records.list().filter((memory) => !kind || memory.kind === kind)),
    create: async (input: MemoryCreateRequest) => create(input),
    supersede: async (id: Memory["id"], input: MemorySupersedeRequest) => supersede(id, input),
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
  const writer = createWriter(records, deps);
  const { remember } = writer;

  return {
    all: records.list,
    remember,
    /** Forgets whichever of these are still there. */
    drop(ids: readonly string[]): void {
      for (const id of ids) if (records.find(id)) records.remove(id);
    },
    client: memoryClient(records, writer),
  };
}
