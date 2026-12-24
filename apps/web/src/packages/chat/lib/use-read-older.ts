import { type RefObject, useEffect, useEffectEvent } from "react";
import type { OlderMessages } from "./use-messages.ts";

/**
 * Asks for the page above once less than a screen is left to scroll up through. Answers with what
 * to call on each scroll.
 */
export function useReadOlder(
  scroller: RefObject<HTMLDivElement | null>,
  older: OlderMessages,
  rowCount: number,
) {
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
  useEffect(() => readOlderUnprompted(), [rowCount, older.busy]);
  return readOlder;
}
