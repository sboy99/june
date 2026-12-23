import type { PageQuery } from "../client.ts";
import { JuneError } from "../errors.ts";

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 100;

/** The page of `items` after the one whose key is the cursor. A limit over the maximum is capped. */
export function paginate<Item>(
  items: readonly Item[],
  query: PageQuery,
  keyOf: (item: Item) => string,
): { items: Item[]; nextCursor: string | null } {
  const { cursor, limit: asked = DEFAULT_LIMIT } = query;
  if (!Number.isInteger(asked) || asked < 1) {
    throw new JuneError("validation", "limit must be a positive integer");
  }
  const limit = Math.min(asked, MAX_LIMIT);
  const after = cursor === undefined ? -1 : items.findIndex((item) => keyOf(item) === cursor);
  if (cursor !== undefined && after < 0) throw new JuneError("validation", "unknown cursor");
  const page = items.slice(after + 1, after + 1 + limit);
  const last = page.at(-1);
  const more = after + 1 + limit < items.length;
  return { items: page, nextCursor: more && last !== undefined ? keyOf(last) : null };
}
