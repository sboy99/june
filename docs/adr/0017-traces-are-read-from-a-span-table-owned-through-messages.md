# Traces are read from a span table, owned through the Turn's message

The web trace view needs a Turn's spans after the fact. They were only appended to JSON Lines files, one per process, with no index, no owner and no way for a user delete to reach them. Ended spans now also go to a `trace_spans` table in `june.db`, and `GET /traces` and `GET /traces/:traceId` read it. The routes are named for traces, not `GET /runs/:id/trace`: a Run is a Schedule's, and both Turns and Runs have traces.

The table has no `user_id`. A span ends, and is stored, before anything knows whose it is: the first spans of a Turn end before its message exists. Instead a trace belongs to the user whose message carries its `trace_id`. That one rule scopes the routes, the export and the delete, so the `traces` `IUserDataSource` must run while the messages still exist. We rejected stamping the configured user on every span (the worker runs jobs for whichever user they name) and buffering a trace until its root ends (a crash would lose it, and a live view could not read it).

Spans hold no message text, tool args or output, as before. The read model joins the stored, redacted forms from `messages` and `tool_calls`, so the table adds no personal content.

Consequences: a trace with no message (a Turn Gate 1 rejected, a background job, an embedding call) is never served and a user delete does not remove its spans; they hold no user content and age out with all spans after 30 days. A Turn whose messages are gone has no trace. The JSON Lines files are unchanged and still outside a user delete.
