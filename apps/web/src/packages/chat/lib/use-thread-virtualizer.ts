import { useVirtualizer, type Virtualizer } from "@tanstack/react-virtual";
import { type RefObject, useCallback, useLayoutEffect, useRef, useState } from "react";
import { offsetOf, type Place, usePlaceStore } from "./places.ts";
import type { Row } from "./rows.ts";

/** A first guess at a row's height, until it is measured. */
const ESTIMATED_ROW_PX = 96;
const ROWS_BEYOND_VIEW = 6;
/** This close to the end still counts as reading the newest line. */
const AT_END_PX = 80;
/** The log's space above and below its rows. The virtualizer's to know, or "the end" is off by it. */
const LOG_PADDING_PX = 16;

export type ThreadVirtualizer = Virtualizer<HTMLDivElement, Element>;

/** Where the thread was left, among these rows. Null opens it at the newest line. */
function openingOf(threadId: string, rows: readonly Row[]) {
  const place = usePlaceStore.getState().places[threadId];
  if (!place) return null;
  const keys = rows.map((row) => row.key);
  const offset = offsetOf(place, keys, ESTIMATED_ROW_PX);
  if (offset === null) return null;
  return { offset: offset + LOG_PADDING_PX, measured: place.measured };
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
    paddingStart: LOG_PADDING_PX,
    paddingEnd: LOG_PADDING_PX,
    ...(opening
      ? { initialOffset: opening.offset, initialMeasurementsCache: opening.measured }
      : {}),
  });

  useLayoutEffect(() => {
    if (!opening) virtualizer.scrollToEnd();
  }, [virtualizer, opening]);

  return virtualizer;
}

const isAtEnd = ({ scrollHeight, scrollTop, clientHeight }: HTMLElement) =>
  scrollHeight - scrollTop - clientHeight <= AT_END_PX;

/**
 * Keeps a reader of the newest line on it as the log changes size: rows that grow, or a composer
 * that takes some of the log's height. Answers with what to call on each scroll, and with what
 * lets the reader be taken off the newest line.
 */
export function usePinned(
  threadId: string,
  scroller: RefObject<HTMLDivElement | null>,
  /** The height of all the rows, which a streaming reply grows. */
  contentHeight: number,
) {
  // A thread left further up opens there, and the rest at their end.
  const [opensAtEnd] = useState(() => !usePlaceStore.getState().places[threadId]);
  const pinned = useRef(opensAtEnd);
  const pin = useCallback(() => {
    const element = scroller.current;
    if (element && pinned.current) element.scrollTop = element.scrollHeight;
  }, [scroller]);

  // On the render that grew the rows, so that no frame is painted short of the end.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the height is what changed, not read.
  useLayoutEffect(pin, [contentHeight, pin]);

  useLayoutEffect(() => {
    const element = scroller.current;
    // As the virtualizer does: a page without one is not resized either.
    const Watcher = element?.ownerDocument.defaultView?.ResizeObserver;
    if (!element || !Watcher) return;
    const watcher = new Watcher(pin);
    watcher.observe(element);
    return () => watcher.disconnect();
  }, [scroller, pin]);

  // Judged on a scroll alone: content that has just grown is not the reader having left.
  const note = useCallback((element: HTMLElement) => {
    pinned.current = isAtEnd(element);
  }, []);
  const unpin = useCallback(() => {
    pinned.current = false;
  }, []);
  return { note, unpin };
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
  return (element: HTMLElement) => {
    const { scrollTop } = element;
    const row = isAtEnd(element) ? undefined : virtualizer.getVirtualItemForOffset(scrollTop);
    reading.current = row ? { key: row.key, within: scrollTop - row.start } : null;
  };
}
