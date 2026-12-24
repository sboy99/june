import { useEffect, useState } from "react";

const MINUTE_MS = 60_000;
const HOUR_MINUTES = 60;
const DAY_MINUTES = 24 * HOUR_MINUTES;

/** How long ago `at` was: `now`, `5m`, `3h`, `2d`. */
export function age(at: string, now: number): string {
  const minutes = Math.round((now - Date.parse(at)) / MINUTE_MS);
  if (minutes < 1) return "now";
  if (minutes < HOUR_MINUTES) return `${minutes}m`;
  if (minutes < DAY_MINUTES) return `${Math.round(minutes / HOUR_MINUTES)}h`;
  return `${Math.round(minutes / DAY_MINUTES)}d`;
}

/** The time, moved on each minute, so that ages do not stand still. */
export function useNow(): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const tick = setInterval(() => setNow(Date.now()), MINUTE_MS);
    return () => clearInterval(tick);
  }, []);
  return now;
}
