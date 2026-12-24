# Live events come from an outbox filled by SQLite triggers

A browser tab has to hear about what changes outside its own Turn: an ask opened or answered elsewhere, a Memory, a Run, a warning. Most of those writes happen in the worker (ADR-0006), whose event bus the API cannot see. The two processes share only `june.db`.

- `GET /events` is a Server-Sent Events stream read with `fetch`, so it carries the bearer token in a header like every other route. The browser's `EventSource` cannot send one, and a token in the query would reach logs. A WebSocket has the same limit and nothing here goes from client to server.
- An event only says what changed (`approval_changed`, `memory_changed`, `job_changed`, `message_changed`, `warn`), and the client reads it again over REST. No content is copied into events, so there is nothing new to redact.
- There is no replay. Every connection starts with `ready`, after which the client refetches. That is correct after any gap, an API restart included, and needs no `Last-Event-ID`.
- Triggers on `approvals`, `runs`, `memories`, `messages` and `tool_calls` write a row to `live_events`; each open stream reads the user's new rows every 500 ms. Every writer in either process is caught, start-up recovery and sweeps included, with no code at any call site. Writing Memory recall times is left out, or every recall would be a change.
- A stored Message, or a Tool call's result, says `message_changed`, so a tab that did not send the Turn reads the reply.
- A warning is a stored Message of kind `warn` (a Run had Tool calls denied) or `error` (it failed) in the Schedule's origin Session, and the channel only announces it, so it survives a reload. Nothing else raises one: the server has no source of warnings about the world.
- The server ends a stream after 10 minutes, so the reconnect checks the token again and a revoked one stops being served.

We rejected writing the outbox from application code, which is typed but has many call sites, two composition roots and nothing to catch a missed one. A call from the worker to the API would need the internal auth ADR-0006 declined. Polling the domain tables cannot see a deletion.

The costs:

- A row's `created_at` comes from SQLite's `unixepoch()`, not from `IClock`, so a test cannot move it, and pruning compares it with the worker's clock.
- Some logic is SQL in a migration. The in-memory repositories emit nothing, and a later migration that rebuilds a watched table drops its triggers and must create them again.
- `live_events` is a notification log, not a queue: nothing records that a row was read, and the worker removes rows older than an hour. It does not bring back the cross-process bus ADR-0005 does without.
- Each tab holds a connection, and a browser allows six to an HTTP/1.1 origin. If that bites, one tab can hold the stream and pass events on to the others.
