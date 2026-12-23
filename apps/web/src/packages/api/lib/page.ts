import { DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE, type Thread } from "@june/contracts/threads";
import type { PageQuery } from "../client.ts";
import { JuneError } from "../errors.ts";

interface Page<Item> {
  items: Item[];
  nextCursor: string | null;
}

/** A limit over the maximum is capped. */
function limitOf({ limit = DEFAULT_PAGE_SIZE }: PageQuery): number {
  if (!Number.isInteger(limit) || limit < 1) {
    throw new JuneError("validation", "limit must be a positive integer");
  }
  return Math.min(limit, MAX_PAGE_SIZE);
}

const unknownCursor = () => new JuneError("validation", "unknown cursor");

/** The first `limit` of the items that follow the cursor. */
function pageOf<Item>(
  following: readonly Item[],
  limit: number,
  cursorOf: (item: Item) => string,
): Page<Item> {
  const items = following.slice(0, limit);
  const last = following.length > limit ? items.at(-1) : undefined;
  return { items, nextCursor: last === undefined ? null : cursorOf(last) };
}

/** The page of `items` after the one whose id is the cursor. */
export function paginate<Item extends { readonly id: string }>(
  items: readonly Item[],
  query: PageQuery,
): Page<Item> {
  const limit = limitOf(query);
  const { cursor } = query;
  const at = cursor === undefined ? -1 : items.findIndex((item) => item.id === cursor);
  if (cursor !== undefined && at < 0) throw unknownCursor();
  return pageOf(items.slice(at + 1), limit, (item) => item.id);
}

type Position = Pick<Thread, "lastActivityAt" | "id">;

/** Last activity first, then the later id, as the server orders Sessions. */
export const byPosition = (a: Position, b: Position): number =>
  Date.parse(b.lastActivityAt) - Date.parse(a.lastActivityAt) ||
  b.id.localeCompare(a.id, "en", { numeric: true });

function positionOf(cursor: string): Position {
  try {
    const [lastActivityAt, id] = JSON.parse(cursor);
    if (typeof id === "string" && !Number.isNaN(Date.parse(lastActivityAt))) {
      return { lastActivityAt, id: id as Thread["id"] };
    }
  } catch {
    // Not a cursor this made: refused below.
  }
  throw unknownCursor();
}

/**
 * The page of `threads`, ordered by `byPosition`, after the position in the cursor. The cursor keeps
 * its place when the thread it was made from moves.
 */
export function paginateThreads(threads: readonly Thread[], query: PageQuery): Page<Thread> {
  const limit = limitOf(query);
  const after = query.cursor === undefined ? undefined : positionOf(query.cursor);
  const following = after ? threads.filter((thread) => byPosition(after, thread) < 0) : threads;
  return pageOf(following, limit, ({ lastActivityAt, id }) => JSON.stringify([lastActivityAt, id]));
}
