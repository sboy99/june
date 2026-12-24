import type { JobHealth } from "../../schedules/status.ts";

const colours: Record<JobHealth["health"], string> = {
  run: "text-accent",
  ok: "text-text",
  fail: "text-error-text",
  wait: "text-muted",
  off: "text-muted",
};

/** `Watch wind` reads `watch.wind`. */
const jobName = (name: string) => name.trim().toLowerCase().replace(/\s+/g, ".");

export function jobRows(jobs: readonly JobHealth[]) {
  return jobs.map(({ id, name, health }) => (
    <li key={id} className="flex justify-between gap-2">
      <span className="min-w-0 truncate">{jobName(name)}</span>
      <span className={colours[health]}>{health}</span>
    </li>
  ));
}
