export const TIMED_OUT = Symbol("timed_out");

/**
 * Waits for `work`, but no longer than `remainingMs`. On a timeout the work is abandoned (the caller
 * aborts it through its signal); a failure it reports later belongs to nobody and is dropped.
 */
export async function raceDeadline<T>(
  work: Promise<T>,
  remainingMs: number,
): Promise<T | typeof TIMED_OUT> {
  if (remainingMs <= 0) {
    abandon(work);
    return TIMED_OUT;
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<typeof TIMED_OUT>((resolve) => {
    timer = setTimeout(() => resolve(TIMED_OUT), remainingMs);
  });
  try {
    const winner = await Promise.race([work, deadline]);
    if (winner === TIMED_OUT) abandon(work);
    return winner;
  } finally {
    clearTimeout(timer);
  }
}

/** Gives up on a promise nobody awaits any more, so a late rejection is not an unhandled one. */
export function abandon(work: Promise<unknown>): void {
  work.then(undefined, () => undefined);
}
