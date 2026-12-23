import { memoryListQuerySchema } from "@june/contracts/memory";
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
