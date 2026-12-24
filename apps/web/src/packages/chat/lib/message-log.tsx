import { useVirtualizer } from "@tanstack/react-virtual";
import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import { MessageRow } from "./message-row.tsx";
import { keepPlace, offsetOf, type Place, placeOf } from "./places.ts";
import type { Row } from "./rows.ts";
import { type StepRef, ToolGroup } from "./tool-group.tsx";
import type { OlderMessages } from "./use-messages.ts";

/** A first guess at a row's height, until it is measured. */
const ESTIMATED_ROW_PX = 96;
const ROWS_BEYOND_VIEW = 6;
/** This close to the end still counts as reading the newest line. */
const AT_END_PX = 48;

type MessageLogProps = {
  readonly threadId: string;
  readonly rows: readonly Row[];
  readonly older: OlderMessages;
  readonly onOpenStep: ((step: StepRef) => void) | undefined;
};

/** The rows of one thread, of which only those near the screen are in the page. */
export function MessageLog({ threadId, rows, older, onOpenStep }: MessageLogProps) {
  // The virtualizer is one mutable object, which the React Compiler would memoize reads of.
  "use no memo";
  const scroller = useRef<HTMLDivElement>(null);
  // Read once, as the list opens. Null opens it at the newest line.
  const [opening] = useState(() => {
    const place = placeOf(threadId);
    const keys = rows.map((row) => row.key);
    const offset = place ? offsetOf(place, keys, ESTIMATED_ROW_PX) : null;
    return place && offset !== null ? { offset, measured: place.measured } : null;
  });
  const virtualizer = useVirtualizer({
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

  // Undefined until a scroll says where the reader is.
  const reading = useRef<Omit<Place, "measured"> | null>(undefined);
  // Reads the element: React hears a scroll before the virtualizer does.
  const noteWhereTheReaderIs = ({ scrollTop, scrollHeight, clientHeight }: HTMLElement) => {
    const atEnd = scrollHeight - scrollTop - clientHeight <= AT_END_PX;
    const row = atEnd ? undefined : virtualizer.getVirtualItemForOffset(scrollTop);
    reading.current = row ? { key: row.key, within: scrollTop - row.start } : null;
  };
  useLayoutEffect(
    () => () => {
      const place = reading.current;
      if (place === undefined) return;
      keepPlace(threadId, place && { ...place, measured: virtualizer.takeSnapshot() });
    },
    [threadId, virtualizer],
  );

  /** Asks for the page above once less than a screen is left to scroll up through. */
  const readOlder = () => {
    const log = scroller.current;
    // A page that failed waits for Retry, or every scroll would ask again.
    if (!log || !older.available || older.failed) return;
    if (log.scrollTop <= log.clientHeight) older.load();
  };
  // Without a scroll: a log too short to have one, or a reader already at the top, where no further
  // scroll is reported, when a page or a re-read lands.
  const readOlderUnprompted = useEffectEvent(readOlder);
  // biome-ignore lint/correctness/useExhaustiveDependencies: these say when to look again.
  useEffect(() => readOlderUnprompted(), [rows.length, older.busy]);

  return (
    <div
      ref={scroller}
      data-testid="chat-log"
      onScroll={(event) => {
        noteWhereTheReaderIs(event.currentTarget);
        readOlder();
      }}
      className="h-full overflow-auto py-4"
    >
      <div data-sizer className="relative w-full" style={{ height: virtualizer.getTotalSize() }}>
        {virtualizer.getVirtualItems().map(({ index, key, start }) => {
          const row = rows[index];
          if (!row) return null;
          return (
            <div
              key={key}
              data-index={index}
              ref={virtualizer.measureElement}
              className="absolute inset-x-0 top-0"
              style={{ transform: `translateY(${start}px)` }}
            >
              <div className="mx-auto flex max-w-chat-max flex-col gap-4 px-8 py-2 max-phone:px-3">
                {row.type === "tools" ? (
                  <ToolGroup steps={row.steps} onOpenStep={onOpenStep} />
                ) : (
                  <MessageRow message={row.message} />
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
