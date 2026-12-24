import { useNextRun } from "../packages/schedules/status.ts";

/** The status bar's next run, and the way to the Schedules view. Narrow screens drop it. */
export function NextRunLink() {
  const next = useNextRun();
  if (!next) return null;
  return (
    <a
      href="#schedules"
      className="truncate hover:text-text focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent max-medium:hidden"
    >
      next: {next.name} {next.countdown}
    </a>
  );
}
