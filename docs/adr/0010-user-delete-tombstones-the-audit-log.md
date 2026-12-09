# Deleting a user tombstones their audit rows instead of removing them

`UserDataService` deletes everything held for a user: messages, memories, vectors, affect, jobs and the rest. The audit log is the exception. It is append-only and never pruned, so a user delete rewrites each of the user's audit rows to carry a one-way tombstone hash in place of the `user_id`, and keeps the rest: timestamp, action, Gate, verdict and payload hash. No personal content survives, because the audit log never held message text, only hashes and verdicts, and the security history of every Gate decision does survive.

We chose this over hard-deleting the audit rows. That would let a deleted user's blocked injection attempt or approved tool call disappear, which defeats the log's purpose and breaks its append-only guarantee. We also rejected leaving the `user_id` in place, because that would make "delete everything" untrue.

Consequences: the tombstone is a keyed hash, so the same user always maps to the same token and their rows still correlate with each other, but nobody can recover the id from it. The audit table needs one narrow, tested update path for tombstoning, the single exception to append-only, and it must change nothing but the user columns. Each later stage that adds a table registers it with `UserDataService`, and an Eval fails if a table with a `user_id` column is not registered.
