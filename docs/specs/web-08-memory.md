# web-08 · Memory

## Problem Statement

June remembers things about people and places, and users must be able to see and correct that memory: what she knows, why, and how to make her forget it. Without a view, memory is a black box. Without forget, it is a liability. The backend's rule 9 (inspect and delete from day one) needs a surface.

## Solution

A Memory view lists everything June remembers, with search, a kind filter (semantic, episodic), importance, age, and a Forget button with undo. Users can teach June a fact directly. Anything that looks like a secret or personal detail is refused: hinted in the form, enforced by Gate 3 on the server. A short peek in the left sidebar shows the most recent memories.

## User Stories

1. As a user, I want to see every memory June holds, as key and value, so that I know what she knows.
2. As a user, I want to search memories as I type, so that I find one in a long list.
3. As a user, I want to filter by semantic or episodic, so that I can separate facts from events.
4. As a user, I want to see each memory's importance and age, so that I understand why it comes up.
5. As a user, I want to forget a memory in one click, with Undo for five seconds, so that I can fix mistakes either way.
6. As a user, I want a forgotten memory to stop showing up in June's answers on the next turn, so that forget means forget.
7. As a user, I want to add or update a memory myself, so that I can correct June without arguing in chat.
8. As a user, I want to be stopped from saving a password, key or card number, with a plain reason, so that secrets never land in memory.
9. As a user, I want the left sidebar to show the five most recent memories, so that I see context while chatting.
10. As a user, I want the memory list to update when June learns something in chat, so that the view is never stale.
11. As a user, I want an empty state that says June remembers nothing, so that I know it's a clean slate, not a failure.

## Implementation Decisions

- `memory` entry points: `index.ts` exports `MemoryView`, and `peek.ts` exports `MemoryPeek` (for the left slot). `memory` may not import `threads`: shared helpers (age, toast hooks) move to a foundation package.
- The server Memory has no key, only `content`. The UI shows key and value by splitting `content` at the first colon followed by whitespace, so a time such as 17:00 splits nothing (no such colon: value only).
- Data comes from `api.memory.list / create / supersede / forget`. Create is `POST /memories`. A correction is `PUT /memories/:id`, which supersedes the Memory, so it comes back with a new id. Teaching an existing key supersedes that Memory.
- Forget is optimistic, and its `DELETE` waits for a 5 s window of its own timer; Undo cancels it (ADR-0016). There is no restore route and no soft delete. In `api`, a `JuneClient` decorator queues the forget, `list` hides queued ids, `messages.send` sends the queued deletes first (and fails if one fails), `pagehide` sends them, every `DELETE` uses `keepalive`, teaching a pending key sends its delete first, and a 404 counts as success. Each pending forget has its own Undo.
- The client-side secret check in `memory/lib` (card numbers included) is a hint only. The server is the authority: it answers 422 with a plain reason whenever Gate 3 would redact anything, secret or personal detail, stores nothing, and the form shows the reason as an error. Chat and Extraction still redact.
- Live updates: the `memory_changed` stream event invalidates the memory query.
- Search and filter are client-side over the loaded list, debounced 100 ms. Server-side search comes later if lists grow past a few thousand.
- The view sorts by importance, then recency. The peek shows the five newest.

## Testing Decisions

- On the fake client: seed memories; search narrows; the kind filter narrows; forget removes, and Undo brings back the same id without a `DELETE`.
- Secret test: "api key sk-…" is refused with a message and nothing is written.
- Server: create, edit, rejection and unknown id over the HTTP routes.
- Integration with chat: "remember mara's ankle is better" in chat updates `MemoryView` without a reload.
- Recall test against HTTP once S3 is up: a forgotten memory is absent from the next turn's context (matches S3's exit criterion).

## Out of Scope

- Editing provenance or importance by hand.
- Affect state and reflection output (S5).
- Bulk delete.

## Further Notes

No agent doc changes in this stage.
