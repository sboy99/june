import {
  forgetAllResponseSchema,
  type Memory,
  type MemoryCreateRequest,
  type MemoryListQuery,
  type MemoryUpdateRequest,
  memoryListSchema,
  memorySchema,
} from "@june/contracts/memory";
import type { Http } from "./http.ts";

const pathOf = (id: Memory["id"]) => `/memories/${encodeURIComponent(id)}`;

const write = (method: "POST" | "PUT", input: unknown): RequestInit => ({
  method,
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(input),
});

/** The server lists newest first; the client promises importance first. */
const byImportance = (a: Memory, b: Memory) =>
  b.importance - a.importance || Date.parse(b.createdAt) - Date.parse(a.createdAt);

/** `JuneClient.memory` over the June API. */
export function createHttpMemory(http: Http) {
  return {
    list: async ({ kind }: MemoryListQuery = {}) => {
      const search = kind ? `?${new URLSearchParams({ kind })}` : "";
      const memories = await http.json(memoryListSchema, `/memories${search}`);
      return memories.toSorted(byImportance);
    },
    create: (input: MemoryCreateRequest) =>
      http.json(memorySchema, "/memories", write("POST", input)),
    update: (id: Memory["id"], input: MemoryUpdateRequest) =>
      http.json(memorySchema, pathOf(id), write("PUT", input)),
    forget: async (
      id: Memory["id"],
      { keepalive = false }: { readonly keepalive?: boolean } = {},
    ) => {
      // `signal` is not passed on: it calls off a forget that is still waiting, never one sent.
      await http.request(pathOf(id), { method: "DELETE", keepalive });
    },
    forgetAll: () => http.json(forgetAllResponseSchema, "/memories", { method: "DELETE" }),
  };
}
