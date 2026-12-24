# A Turn's events are logged in memory, so a dropped stream can resume

A Turn used to be pulled by the response of `POST /sessions/:id/messages`, so a dropped connection cancelled it and nothing could be read again. Now each Turn runs on its own into a log kept by `LiveTurns` (`apps/api/sessions/live-turns.ts`), and responses only read that log.

- Every event of a live Turn has an SSE `id`, counting from 1 within the Turn. `GET /sessions/:id/stream` sends the events after `Last-Event-ID` for the Session's latest Turn, or for the Turn named by `?turnId=`. With an `Idempotency-Key` header it streams the Turn whose message was sent under that key, so a client that never saw the Turn's id joins its own Turn and no newer one. It answers 404 when no log is held.
- `POST /sessions/:id/cancel` cancels the Session's running Turns and answers `{ cancelled }`. A cancelled Turn stores its partial reply and ends with `done` `{ partial: true, stopReason: "cancelled" }`. A tool already running finishes first, and its result is kept.
- A dropped connection no longer cancels at once. A Turn nobody has read for 30 seconds is cancelled. A finished Turn's log is kept for 5 minutes.

The log lives in the API process. A restart loses it, but also loses the Loop writing it (ADR-0004), so there is nothing left to resume: the client reads the stored history instead. We chose this over a `turn_events` table, which would need a migration, a write per delta, redaction and retention rules and a place in user export and delete (ADR-0010), to replay a Turn that can no longer go on. We also rejected keeping no log and re-reading the stored reply: the text would freeze until the Turn ended, and a pending approval could not be shown again.

This amends ADR-0004: "the client disconnects" now means "stays away past the grace period" (or cancels), and a pending Approval can be answered during that time. The cost is that a client which gives up without cancelling, such as a CLI killed with Ctrl-C, leaves the Turn spending for up to 30 more seconds.
