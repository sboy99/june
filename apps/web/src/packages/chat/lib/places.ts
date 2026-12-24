import type { VirtualItem } from "@tanstack/react-virtual";
import { create, type StoreApi, type UseBoundStore } from "zustand";

/** Where a thread was left: the row at the top of the screen, and how far into it. */
export type Place = {
  readonly key: VirtualItem["key"];
  readonly within: number;
  /** The sizes of the rows measured so far, so that they are not guessed again. */
  readonly measured: VirtualItem[];
};

type PlaceState = {
  /** By thread id, until the page is closed. A thread left at its newest line has none. */
  readonly places: Readonly<Record<string, Place>>;
  /** `null` forgets the thread's place. */
  readonly keep: (threadId: string, place: Place | null) => void;
};

export const usePlaceStore: UseBoundStore<StoreApi<PlaceState>> = create<PlaceState>()((set) => ({
  places: {},
  keep: (threadId, place) =>
    set(({ places }) => {
      const { [threadId]: _, ...others } = places;
      return { places: place ? { ...others, [threadId]: place } : others };
    }),
}));

/** How far down `place` is among rows with these keys, or null when its row is not there. */
export function offsetOf(
  place: Place,
  keys: readonly VirtualItem["key"][],
  estimate: number,
): number | null {
  const index = keys.indexOf(place.key);
  if (index < 0) return null;
  const sizes = new Map(place.measured.map(({ key, size }) => [key, size]));
  const above = keys
    .slice(0, index)
    .reduce<number>((sum, key) => sum + (sizes.get(key) ?? estimate), 0);
  return above + place.within;
}
