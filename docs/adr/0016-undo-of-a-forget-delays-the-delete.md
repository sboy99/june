# Undo of a forget delays the DELETE

The web app offers Undo for five seconds after Forget, and Forget means a Memory is deleted for good. The client therefore holds the `DELETE` until a 5 s window of its own timer ends, and Undo cancels it. Nothing is destroyed before the window ends, so the server needs no restore route.

We rejected a soft delete with a restore: it contradicts Forget, and every read of Memories (Recall, list, export, re-index, sweep, Reflection) would have to filter the rows out until a purge job removed them. We rejected deleting and creating again: the wire record has no confidence or Provenance, the superseded chain goes with the delete, vectors would be embedded again, TTL would restart and Gate 3 could refuse the old text.

The costs:

- A message sent inside the window must not recall the Memory, so the client sends its queued deletes before the message, and the send fails if one fails.
- Another tab, the CLI, a Run or Reflection can still see the Memory for up to 5 s.
- Teaching a key whose Memory is still waiting sends that delete first, so an Undo cannot bring back a second Memory with the key.
- A tab that closes flushes on `pagehide`, and every `DELETE` is sent with `keepalive` so that one already on its way survives too. A browser crash inside the window loses the forget.

A user's own writes (`POST` and `PUT /memories`) are also refused where Extraction would redact: storing `[REDACTED:...]` in place of what someone typed reads as saved when it was not. Gate 3 matches shapes (keys, tokens, cards, emails, phone numbers), so a bare password is not caught.
