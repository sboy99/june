import {
  forgetAllResponseSchema,
  type Memory,
  type MemoryCreateRequest,
  type MemoryListQuery,
  type MemorySupersedeRequest,
  memoryListSchema,
  memorySchema,
} from "@june/contracts/memory";
import type { Http } from "./http.ts";
import { byImportance } from "./memory-order.ts";

const pathOf = (id: Memory["id"]) => `/memories/${encodeURIComponent(id)}`;

const write = (method: "POST" | "PUT", input: unknown): RequestInit => ({
  method,
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(input),
});

/** `JuneClient.memory` over the June API. */
export function createHttpMemory(http: Http) {
  return {
    list: async ({ kind }: MemoryListQuery = {}) => {
      const search = kind ? `?${new URLSearchParams({ kind })}` : "";
      const memories = await http.json(memoryListSchema, `/memories${search}`);
      // The server lists newest first.
      return byImportance(memories);
    },
    create: (input: MemoryCreateRequest) =>
      http.json(memorySchema, "/memories", write("POST", input)),
    supersede: (id: Memory["id"], input: MemorySupersedeRequest) =>
      http.json(memorySchema, pathOf(id), write("PUT", input)),
    // `keepalive`: a tab closed while the delete is on its way must not call it off.
    forget: async (id: Memory["id"]) => {
      await http.request(pathOf(id), { method: "DELETE", keepalive: true });
    },
    forgetAll: () => http.json(forgetAllResponseSchema, "/memories", { method: "DELETE" }),
  };
}
