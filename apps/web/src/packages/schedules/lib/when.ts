/** This browser's zone and clock. */

export const browserZone = (): string => Intl.DateTimeFormat().resolvedOptions().timeZone;

const pad = (value: number) => String(value).padStart(2, "0");

/** `18:00`. */
export function timeOf(at: number | string): string {
  const date = new Date(at);
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** `Fri 2 Jan 18:00`. */
export function dayAndTimeOf(at: number | string): string {
  const date = new Date(at);
  const weekday = date.toLocaleDateString("en-GB", { weekday: "short" });
  const month = date.toLocaleDateString("en-GB", { month: "short" });
  return `${weekday} ${date.getDate()} ${month} ${timeOf(at)}`;
}
