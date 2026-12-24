const SECOND_MS = 1000;
const MINUTE_MS = 60_000;
const HOUR_MINUTES = 60;
const DAY_HOURS = 24;

/** How long until something `ms` away: `30s`, `15m`, `2h 5m`, `3d 1h`. */
export function countdown(ms: number): string {
  if (ms <= 0) return "now";
  const minutes = Math.round(ms / MINUTE_MS);
  if (minutes < 1) return `${Math.max(1, Math.round(ms / SECOND_MS))}s`;
  if (minutes < HOUR_MINUTES) return `${minutes}m`;
  const hours = Math.floor(minutes / HOUR_MINUTES);
  if (hours < DAY_HOURS) return `${hours}h ${minutes % HOUR_MINUTES}m`;
  return `${Math.floor(hours / DAY_HOURS)}d ${hours % DAY_HOURS}h`;
}
