import { useSyncExternalStore } from "react";

const SECOND_MS = 1000;

let listeners: ReadonlySet<() => void> = new Set();
let interval: ReturnType<typeof setInterval> | undefined;

function subscribe(listener: () => void) {
  listeners = new Set([...listeners, listener]);
  interval ??= setInterval(() => {
    for (const tell of listeners) tell();
  }, SECOND_MS);
  return () => {
    listeners = new Set([...listeners].filter((other) => other !== listener));
    if (listeners.size > 0) return;
    clearInterval(interval);
    interval = undefined;
  };
}

const thisSecond = () => Math.floor(Date.now() / SECOND_MS) * SECOND_MS;

/** The time to the second. Every countdown on the page shares one interval. */
export const useSecond = (): number => useSyncExternalStore(subscribe, thisSecond);
