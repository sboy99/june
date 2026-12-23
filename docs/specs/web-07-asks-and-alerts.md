# web-07 · Asks, warnings and errors

## Problem Statement

June must ask before anything that can't be undone, and the user must be able to answer in place. Warnings about the world and errors from June's own tools must stand out, and the user needs to know how many there are without scrolling. Scheduled runs can't ask anyone, so they must never show an ask the user can't meaningfully answer.

## Solution

ASK rows carry the target and its scope, with a safe button and a danger button. Answering posts a decision, collapses the row into a tool row with the result, and syncs across tabs. While an ask is open, the composer is locked. WARN and ERROR rows come from stream and job events. `chat` exposes `useChatStatus()`, so the status bar shows the counts, and clicking a count jumps to the latest such row.

## User Stories

1. As a user, I want June to ask "Delete depot-cache/* (3 routes)?" before deleting, so that nothing is lost by accident.
2. As a user, I want the safe choice on the left and the destructive verb on the right in red, so that I don't misclick.
3. As a user, I want an answered ask to collapse into a one-line record of what I chose, so that the log stays honest.
4. As a user, I want to be unable to send a new message while an ask is open, with the placeholder telling me why, so that I answer first.
5. As a user with two tabs open, I want an answer in one tab to update the other within a second, so that I can't answer twice.
6. As a user, I want warnings about the Choir, Weepers or weather in yellow, so that I notice them.
7. As a user, I want June's own failures in red, saying what failed and what happens next, so that I'm not left guessing.
8. As a user, I want the warning and error counts in the status bar, so that I see trouble from any view.
9. As a user, I want clicking a count to take me to the latest such row, highlighted, so that I find it fast.
10. As a user, I want a scheduled run that wanted to delete something to show a WARN saying it was denied, never an ASK, so that I'm not asked about something that already didn't happen.
11. As a screen reader user, I want warnings announced politely and errors assertively, so that I hear them at the right urgency.

## Implementation Decisions

- ASK rows render from `ask` stream events, which carry `approvalId`, `verb`, `target`, `scope` and `state`.
- Answering calls `api.approvals.decide(approvalId, 'approve' | 'deny')`. The row updates optimistically and rolls back on failure with an ERROR row.
- Cross-tab sync uses `BroadcastChannel` for instant updates, with the server's `approval_changed` event as the source of truth.
- The composer lock is derived from the thread's open approvals, not stored separately.
- WARN rows have `role="status"`; ERROR rows have `role="alert"`.
- New entry point `chat/status.ts` exports `useChatStatus()`, which returns `{ warnings, errors, busy, jumpTo(kind) }`. `App.tsx` puts the counts in the shell's status slot.
- `jumpTo` switches to the thread holding the latest row of that kind, scrolls it into view in the virtual list, and flashes it once (respecting reduced motion).
- Unattended runs: the server already turns ask into deny for scheduled runs (S4). The web just renders the resulting WARN. Add a guard: an `ask` event on a run whose principal is `scheduler` renders as a WARN, never an ASK.

## Testing Decisions

- On the fake client: send "delete depot cache"; assert the ASK row and the locked composer; approve; assert the collapsed row, the unlocked composer and the memory removal.
- Deny path: assert "Leaving it." and no deletion.
- Cross-tab: two `ChatView`s on one fake client and a shared channel stub; answering in one updates the other.
- Status: seed warnings and errors; assert the counts; `jumpTo('err')` selects the right thread and row.

## Out of Scope

- Push notifications for asks outside the app.
- Approvals as a separate package (an open question in the plan; revisit when a second surface needs it).

## Further Notes

No agent doc changes in this stage.
