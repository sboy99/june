import { useVirtualizer, type Virtualizer } from "@tanstack/react-virtual";
import { type RefObject, useLayoutEffect, useRef, useState } from "react";
import { offsetOf, type Place, usePlaceStore } from "./places.ts";
import type { Row } from "./rows.ts";

/** A first guess at a row's height, until it is measured. */
const ESTIMATED_ROW_PX = 96;
const ROWS_BEYOND_VIEW = 6;
/** This close to the end still counts as reading the newest line. */
const AT_END_PX = 48;

export type ThreadVirtualizer = Virtualizer<HTMLDivElement, Element>;

/** Where the thread was left, among these rows. Null opens it at the newest line. */
function openingOf(threadId: string, rows: readonly Row[]) {
  const place = usePlaceStore.getState().places[threadId];
  if (!place) return null;
  const keys = rows.map((row) => row.key);
  const offset = offsetOf(place, keys, ESTIMATED_ROW_PX);
  return offset === null ? null : { offset, measured: place.measured };
}

/** A virtualizer over one thread's rows, opened where the thread was left. */
export function useThreadVirtualizer(
  threadId: string,
  rows: readonly Row[],
  scroller: RefObject<HTMLDivElement | null>,
): ThreadVirtualizer {
  // The virtualizer is one mutable object, which the React Compiler would memoize reads of.
  "use no memo";
  // Read once, as the list opens.
  const [opening] = useState(() => openingOf(threadId, rows));
  const virtualizer = useVirtualizer<HTMLDivElement, Element>({
    count: rows.length,
    getScrollElement: () => scroller.current,
    getItemKey: (index) => rows[index]?.key ?? index,
    estimateSize: () => ESTIMATED_ROW_PX,
    overscan: ROWS_BEYOND_VIEW,
    // Keeps the line being read in place when older ones arrive above it.
    anchorTo: "end",
    followOnAppend: true,
    scrollEndThreshold: AT_END_PX,
    ...(opening
      ? { initialOffset: opening.offset, initialMeasurementsCache: opening.measured }
      : {}),
  });

  useLayoutEffect(() => {
    if (!opening) virtualizer.scrollToEnd();
  }, [virtualizer, opening]);

  return virtualizer;
}

/**
 * Keeps the thread's place when the list goes. Answers with what to call on each scroll, with the
 * scrolling element.
 */
export function useKeptPlace(threadId: string, virtualizer: ThreadVirtualizer) {
  "use no memo";
  // Undefined until a scroll says where the reader is.
  const reading = useRef<Omit<Place, "measured"> | null>(undefined);
  useLayoutEffect(
    () => () => {
      const place = reading.current;
      if (place === undefined) return;
      const measured = place && { ...place, measured: virtualizer.takeSnapshot() };
      usePlaceStore.getState().keep(threadId, measured);
    },
    [threadId, virtualizer],
  );

  // Reads the element: React hears a scroll before the virtualizer does.
  return ({ scrollTop, scrollHeight, clientHeight }: HTMLElement) => {
    const atEnd = scrollHeight - scrollTop - clientHeight <= AT_END_PX;
    const row = atEnd ? undefined : virtualizer.getVirtualItemForOffset(scrollTop);
    reading.current = row ? { key: row.key, within: scrollTop - row.start } : null;
  };
}
