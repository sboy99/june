# web-09 · Schedules and the field report

## Problem Statement

June works while nobody is watching: she checks the wind every 15 minutes, scans the radio, and compacts memory at night. Users need to create, read, pause and debug those schedules, see when each runs next, and see what happened when one failed. They also need a glanceable summary of threat, route legs and job health beside the chat.

## Solution

A Schedules view lists every schedule: name, prompt, cron with a plain-English reading, target thread, next run, last result, and a pause switch. Users create and edit schedules in a form with presets and a live preview of the next three runs, and they can run one now. A run log below lists recent runs with a status filter. The field-report panel on the right shows THREAT, LEGS and JOBS, with job state read from `schedules`.

## User Stories

1. As a user, I want to see all my schedules with their next run counting down, so that I know what June will do and when.
2. As a user, I want each cron shown in plain words ("every 15 min", "weekdays at 18:00"), so that I don't have to read cron.
3. As a user, I want to create a schedule with a name, what June should do, when, and which thread gets the result, so that results land where I'll see them.
4. As a user, I want cron presets and a free cron field, with the next three run times previewed as I type, so that I get the timing right.
5. As a user, I want an invalid cron flagged inline before I save, so that I never save a broken schedule.
6. As a user, I want to pause and resume a schedule with a switch, so that I can stop it without losing it.
7. As a user, I want to run a schedule now, so that I can test it.
8. As a user, I want to delete a schedule with a confirm dialog, so that I don't delete one by accident.
9. As a user, I want a log of recent runs with status (ok, fail, denied, running), duration and a one-line note, so that I can see what happened.
10. As a user, I want to filter the log by status, so that I can find failures.
11. As a user, I want a failed run to post one ERROR to its thread and mark the tab red, not one per retry, so that failures are visible but not noisy.
12. As a user, I want the form to tell me that scheduled runs can't ask and risky tools are off, so that I know what June will refuse to do alone.
13. As a user, I want "Schedule this…" from the composer menu to open the form with my message prefilled, so that I can turn a request into a routine.
14. As a user, I want the status bar to show the next schedule and its countdown, so that I see it from any view.
15. As a user, I want the field report's JOBS list to show each schedule as run, ok, fail, wait or off, so that I see job health beside the chat.
16. As a user, I want THREAT counts and LEGS progress in the field report, so that the world state is always in view.

## Implementation Decisions

- `schedules` entry points: `index.ts` exports `SchedulesView`, and `status.ts` exports `useNextRun()` and `useJobHealth()`, for the status bar and field report.
- Data: `api.schedules.list / create / update / delete / runNow` and `api.jobRuns.list({ status?, limit })`. The server (croner, S4) owns scheduling and is the source of truth for `nextRunAt`.
- The client cron module in `schedules/lib` parses five-field cron for validation, human-readable text and the three-run preview only. It never fires jobs. Port it from the prototype's parser. On save, the server's `nextRunAt` replaces the client's preview.
- Countdowns tick from one shared one-second interval in `schedules`, not one per row.
- Live updates: `job_changed` and `schedule_changed` stream events invalidate the schedule and run queries.
- Form validation: name and prompt required, valid cron, and no secrets in the prompt (the same pattern list as memory).
- `field-report` imports only `schedules/status.ts` for JOBS. THREAT and LEGS come from the active thread's run state via `api` (`threads.state(threadId)`). Until the server exposes run state, the fake supplies it and HTTP returns empty sections.
- The delete confirm uses `ui`'s Dialog with "Leave it" and "Delete".

## Testing Decisions

- Cron unit tests through the `schedules` entry point's exported helpers, or through the form's preview: `*/15 * * * *`, `0 */2 * * *`, `0 18 * * 1-5`, ranges, lists, and day-of-month OR day-of-week.
- On the fake client: create, then the row appears with its next run; pause hides the countdown; Run now adds a running entry that settles to ok or fail; delete with confirm removes the row.
- Failure dedupe: a failing schedule with retries posts exactly one ERROR to its thread.
- Field report: `useJobHealth` maps the latest run per schedule to run, ok, fail, wait or off.
- Against HTTP once S4 is up: the UI's next run matches the server's croner time.

## Out of Scope

- Multi-step workflows across jobs.
- Time zone picker (use the browser's zone; the server stores UTC).
- Sub-agent configuration (`delegate_task`).

## Further Notes

No agent doc changes in this stage.
