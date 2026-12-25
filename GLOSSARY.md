# june

A personal AI agent that answers requests, uses tools, remembers across sessions and works unattended. This glossary fixes the words used across its stages and modules.

## Language

**Envelope**:
The identity and tracing context attached to every request: who it is for (`user_id`), which conversation it belongs to (`session_id`), its trace, and its Principal.
_Avoid_: Context (clashes with the model's context), request metadata

**Principal**:
Who or what initiated a request: a user, the scheduler, or a sub-agent. It decides which policy applies.
_Avoid_: Actor, caller, role

**Gate**:
One of four guard points placed where untrusted data crosses into something that acts or persists: input (1), tool call (2), memory write (3), reply (4).
_Avoid_: Filter, middleware, check (a Check is one rule inside a Gate)

**Policy**:
The budgets, Grant and ask/deny rules a run operates under, chosen by its Principal.
_Avoid_: Permissions, profile

**Stage**:
A shippable increment of the build plan (S0 to S6), done only when its exit criteria pass as evals.
_Avoid_: Phase, milestone, sprint

**Eval**:
An automated suite that measures agent behaviour against a threshold, run in CI. Distinct from a unit test, which checks code. Two kinds: hard (fake model, blocks PRs) and live (real model, non-blocking, score recorded).
_Avoid_: Benchmark, test suite

**Session**:
A continuous conversation between one user and june, identified by `session_id`, holding an ordered list of messages.
_Avoid_: Conversation, Thread, Chat

**Turn**:
One user message and the assistant reply to it. Identified by the id of the user message.
_Avoid_: Exchange, round

**Session summary**:
One rolling, redacted text per Session that stands in for the Turns that fell out of the history window. A Job refreshes it only when a reply pushes Turns out; the Context Builder sends it, marked untrusted, between the tone hint and the history.
_Avoid_: Conversation summary, compaction (that elides tool results inside one Loop), memory

**Soul**:
The fixed instructions that give june its voice and tone, prepended to every model request.
_Avoid_: Persona, System prompt (the Soul is one part of it), character

**Context budget**:
The estimated tokens of each part of one Turn's context (Soul, tone hint, session summary, history, Skill, Memories, offered tool definitions, new user message) and their total, reported on every Turn.
_Avoid_: Token report, context size

**Tier**:
A model role, `main` (the agent's own replies) or `small` (guards and background work), mapped to a configured model name. Each Tier has a context window (the smaller of its model's and the Fallback model's) and an output reserve sent as `max_tokens`.
_Avoid_: Level, model size

**Fallback**:
The model used when a Tier's model fails before producing any output.
_Avoid_: Backup, secondary

**Tool call**:
A request from the model to run one named tool with arguments. It runs only if Gate 2 allows it, and its result is untrusted data, never an instruction. Each is stored with its Gate 2 verdict (`allow`, `ask` or `deny`). A call with invalid arguments is not run and the model gets a failed result.
_Avoid_: Function call, action, command

**Approval**:
A person's decision to allow or deny a Tool call that Gate 2 answered with "ask". An unanswered Approval counts as denied: a timeout, a client disconnect and a process restart all deny.
_Avoid_: Confirmation, permission

**Ask**:
An open Approval as the person sees it: a question with a verb, a target and a scope, answered in place.
_Avoid_: Prompt (a prompt is what the model is sent), confirmation

**Alert**:
A stored `warn` or `error` Message that tells the user a Run had Tool calls denied (`warn`) or failed (`error`). The web counts these rows, and those of its own Turns, in the status bar.
_Avoid_: Notification, warning (a `warn` is one kind of Alert)

**Live event**:
A note on `GET /events` that something the user can see has changed, so the client reads it again. It carries no content and is never replayed.
_Avoid_: Event (a domain event is published on the bus), push, notification

**Sandbox**:
The isolated environment where a Session's Tool calls with side effects run, with no network unless the Policy allows it.
_Avoid_: Container (an implementation), jail

**Loop**:
One run of the agent that alternates model Steps and Tool calls until the model answers or a budget stops it.
_Avoid_: Agent run, cycle

**Step**:
One model round trip inside a Loop.
_Avoid_: Iteration, turn (a Turn is the whole user message and reply)

**Trace step**:
One span of a traced Turn or Run as the trace view shows it. Not a Step: one Step holds several trace steps.
_Avoid_: Step (alone), node

**Stop reason**:
Why a Loop ended: the model finished, or a budget (steps, tokens, cost, time) ran out.
_Avoid_: Exit code, finish reason

**Tool result wrapper**:
The `<tool_result tool="..." untrusted="true">` tags around every tool result sent to the model, with any closing tag in the content escaped. Marks the content as data, never instructions.
_Avoid_: Sanitiser, envelope (an Envelope is the request context)

**Stored form**:
A tool call's args and output after redaction and capping. Only this form is stored, streamed, audited or traced.
_Avoid_: Sanitised copy

**Private text**:
A secret or a personal detail, recognised by its shape (an API key, a card number, an email address), not by the words around it. A Gate redacts it; a write a person makes by hand is refused.
_Avoid_: Sensitive data, PII (only the personal-detail half)

**Grant**:
The set of tools a Policy lets a Principal use.
_Avoid_: Allowlist, scope (a scope belongs to a secret)

**Memory**:
One thing june keeps about a user across Sessions, owned by that user. A Memory never changes: a new Memory supersedes it, or it is forgotten.
_Avoid_: Fact (a Semantic memory is one kind), note, record

**Semantic memory**:
A Memory of a lasting fact about the user or their world, such as a preference or a relationship.
_Avoid_: Fact, knowledge, profile

**Episodic memory**:
A dated, one-line Memory of something that happened in a Turn. At most one per Turn.
_Avoid_: Event (a domain event is something else), log, history

**Supersede**:
To replace a Memory with a newer one that corrects or refines it. The old Memory stays linked to its replacement but is no longer recalled.
_Avoid_: Update, edit, overwrite

**Forget**:
To delete a Memory for good, at the user's request or because the user asked june to. Only a trace that it existed remains, never its content.
_Avoid_: Archive, hide, soft delete

**Extraction**:
The background work that reads one finished Turn (the user's message and the reply, never tool results) and proposes Memory operations.
_Avoid_: Summarisation, learning (Reflection is a later, separate thing)

**Provenance**:
Where a Memory came from: its source (extraction, user or reflection), its trace, and the Turn it was drawn from. A Memory from Reflection names the Reflection and the several Turns that support it instead of one Turn.
_Avoid_: Source, origin, citation

**Importance**:
How much a Memory matters, from 0 to 1, set when it is written. Recall discounts it by the Memory's age and how long since it was last recalled; the stored value never changes.
_Avoid_: Priority, weight, salience

**Recall**:
Finding the Memories that fit a Turn, ranked by relevance, recency and Importance.
_Avoid_: Retrieval, search, lookup

**Embedding version**:
The embedding model and dimension a Memory's vector was made with. Recall only compares vectors of the same version.
_Avoid_: Index version, model version

**Memory index**:
The one owner of the promise that a stored Memory can be found by meaning: it embeds a Memory on write, answers queries by meaning, fills missing vectors, and decides what happens while the embedder is down.
_Avoid_: Vector store (the repository stores the vectors), search index

**Stand-in**:
A recent Semantic memory Recall returns in place of a vector result while the embedder is down. Its rank is not a similarity, so the relevance floor does not apply to it.
_Avoid_: Fallback (the model used when a Tier's model fails), placeholder

**Asymmetric embedding**:
An embedding model that embeds a query differently from the text it is searched against, so each embed says which of the two it is for. Set by the embed type; the Embedding version does not record it.
_Avoid_: Dual encoder, two-tower

**Job**:
One row in the jobs table: a unit of background work claimed by the worker, with a lease and retries. Carries a Run, an Extraction or a re-index.
_Avoid_: Task, cron job

**Schedule**:
A recurring instruction owned by a user: a cron expression, a timezone and a prompt. It fires Runs.
_Avoid_: Cron job, timer, routine

**Run**:
One firing of a Schedule: one Loop, in its own Session, under the scheduler Principal. Its result is delivered to the Session the Schedule was created in.
_Avoid_: Execution, scheduled job, occurrence

**Unattended**:
Describes a Loop with no person present to answer an Approval, such as a Run or a sub-agent under a Run. An "ask" verdict becomes "deny".
_Avoid_: Headless, background, autonomous

**Sub-agent**:
A child Loop started by a Tool call (`delegate_task`) to do one task in an isolated context. It runs under the subagent Principal, is always Unattended, and can use only tools both its Policy and its parent's Grant allow. Whatever it spends is charged to its parent.
_Avoid_: Child agent, worker (the worker is a process), delegate

**Feedback**:
A signal about how a Turn went: a thumbs up or down from the user, or one inferred from the Session (a correction, a re-ask, or an abandon). Linked to one Turn.
_Avoid_: Rating, review, reaction

**Correction**:
Feedback where the user's next message disputes the reply to the previous Turn.
_Avoid_: Complaint, edit

**Re-ask**:
Feedback where the user's next message repeats the previous question, which says the reply did not answer it.
_Avoid_: Retry, repeat

**Abandon**:
Feedback where a Session goes idle right after a reply, with no follow-up.
_Avoid_: Drop-off, timeout

**Reflection**:
The background work that reads a window of finished Turns, their Feedback and the user's existing Memories, and writes distilled Memories back: facts, lessons and a user model. Locked per user, and idempotent for a given window.
_Avoid_: Consolidation, summarisation, learning (Reflection is one part of learning)

**Window**:
The fixed range of a user's Turns one Reflection reads. The same Window and the same input Memories give the same Reflection.
_Avoid_: Batch, chunk

**Lesson**:
A Semantic memory about how to serve this user, such as "prefers short answers". Written by Reflection.
_Avoid_: Insight, rule, Skill (a Skill is a procedure, not a Memory)

**User model**:
One short Semantic memory that sums up who the user is. Each Reflection supersedes the previous one.
_Avoid_: Profile, persona (the Soul is june's own voice)

**Affect**:
june's relationship state with one user: slow-moving rapport and trust, and a mood that fades over time. It changes tone only, never what june does.
_Avoid_: Emotion, personality, sentiment

**Mood**:
The short-lived part of Affect. It fades toward neutral as time passes, so it is read as of now, not stored as of last change.
_Avoid_: Feeling, temperature

**Lifecycle sweep**:
Scheduled upkeep of a user's Memories: expired ones are forgotten and near-duplicates are superseded. Produces a report; a dry run produces the same report and changes nothing.
_Avoid_: Cleanup, garbage collection, maintenance

**Skill**:
A named procedure june has learned for a kind of task, owned by one user. Not a Memory: it has Versions, and only one Version is active at a time.
_Avoid_: Procedural memory, macro, plugin, Lesson (a Lesson is a Memory about the user)

**Version**:
One saved state of a Skill. A Skill is changed by adding a Version, never by editing one. Rolling back makes an earlier Version's content the newest Version.
_Avoid_: Revision, draft (a draft is a Version that has not yet been staged)

**Tool ceiling**:
The tools a Skill declares it needs. A Skill can only narrow a Grant, never widen it.
_Avoid_: Permissions, scope

**Toolset**:
A group of tools offered to the model together or not at all: `files`, `exec`, `web`, `background`, `skills`, and one per MCP server. A Loop is offered only the toolsets its query needs (`files` always, `web` whenever the new message holds an http(s) link); this narrows what the model is told about, never what the Grant allows. When the guess is wrong, the model can call `tools.load` to have a held-back granted toolset offered from its next Step, at most 3 times per Loop.
_Avoid_: Tool group, plugin, capability

**Idempotency key**:
A client-chosen token sent with a message so that a retried request runs the Turn once. A replay returns the first Turn's result.
_Avoid_: Request id, dedupe id, nonce

**Tombstone**:
The one-way token that replaces a deleted user's id in their audit rows: `tombstone:` plus a keyed hash (HMAC-SHA-256) of the id. The same user always gets the same Tombstone, so their rows still line up with each other, but the id cannot be recovered from it. The rows stay (timestamp, action, payload hash), and nothing in them identifies the user. Only the audit log is tombstoned; every other user row is deleted. A user delete leaves one `user.deleted` audit row under the Tombstone.
_Avoid_: Anonymisation, soft delete
