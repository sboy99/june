import { JuneError } from "../errors.ts";

/** Records by id, in the order they were added. Every change replaces the list. */
export interface Collection<Item> {
  list(): readonly Item[];
  find(id: string): Item | undefined;
  /** Throws `not_found`. */
  get(id: string): Item;
  add(item: Item): void;
  /** Replaces the record that has the item's id. */
  replace(item: Item): void;
  remove(id: string): void;
  clear(): void;
}

export function createCollection<Item extends { readonly id: string }>(
  initial: readonly Item[],
  noun: string,
  /** Told of each change after it, with the record it wrote; nothing for a removal. */
  onChange: (written?: Item) => void = () => undefined,
): Collection<Item> {
  let items = initial;
  const find = (id: string) => items.find((item) => item.id === id);
  const get = (id: string) => {
    const item = find(id);
    if (!item) throw new JuneError("not_found", `${noun} not found`);
    return item;
  };

  return {
    list: () => items,
    find,
    get,
    add: (item) => {
      items = [...items, item];
      onChange(item);
    },
    replace: (next) => {
      items = items.map((item) => (item.id === next.id ? next : item));
      onChange(next);
    },
    remove: (id) => {
      get(id);
      items = items.filter((item) => item.id !== id);
      onChange();
    },
    clear: () => {
      items = [];
      onChange();
    },
  };
}
