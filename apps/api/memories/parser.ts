import { type MemoryId, memoryIdSchema } from "@june/contracts/ids";
import {
  type MemoryCreateRequest,
  memoryCreateRequestSchema,
  memoryListQuerySchema,
} from "@june/contracts/memory";
import type { MemoryKind } from "@june/core";

export type ParsedListQuery =
  | { readonly ok: true; readonly kind?: MemoryKind }
  | { readonly ok: false; readonly error: string };

/** Validates the query of `GET /memories`; no HTTP concerns. */
export function parseListQuery(query: Record<string, string | undefined>): ParsedListQuery {
  const parsed = memoryListQuerySchema.safeParse({ kind: query.kind });
  if (!parsed.success) return { ok: false, error: 'kind must be "semantic" or "episodic"' };
  return parsed.data.kind ? { ok: true, kind: parsed.data.kind } : { ok: true };
}

/** The `:id` of a path, which the router never leaves empty. */
export const parseMemoryId = (id: string): MemoryId => memoryIdSchema.parse(id);

export type ParsedWriteBody =
  | { readonly ok: true; readonly input: MemoryCreateRequest }
  | { readonly ok: false; readonly error: string };

/** Validates the body of `POST /memories` and `PUT /memories/:id`, which share one shape. */
export function parseWriteBody(body: unknown): ParsedWriteBody {
  const parsed = memoryCreateRequestSchema.safeParse(body);
  if (parsed.success) return { ok: true, input: parsed.data };
  return {
    ok: false,
    error: 'kind must be "semantic" or "episodic", content non-empty text, importance from 0 to 1',
  };
}
