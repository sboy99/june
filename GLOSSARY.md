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

**Persona**:
The fixed instructions that give june its voice and tone, prepended to every model request.
_Avoid_: System prompt (the Persona is one part of it), character

**Tier**:
A model role, `main` (the agent's own replies) or `small` (guards and background work), mapped to a configured model name.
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

**Sandbox**:
The isolated environment where a Session's Tool calls with side effects run, with no network unless the Policy allows it.
_Avoid_: Container (an implementation), jail

**Loop**:
One run of the agent that alternates model Steps and Tool calls until the model answers or a budget stops it.
_Avoid_: Agent run, cycle

**Step**:
One model round trip inside a Loop.
_Avoid_: Iteration, turn (a Turn is the whole user message and reply)

**Stop reason**:
Why a Loop ended: the model finished, or a budget (steps, tokens, cost, time) ran out.
_Avoid_: Exit code, finish reason

**Tool result wrapper**:
The `<tool_result tool="..." untrusted="true">` tags around every tool result sent to the model, with any closing tag in the content escaped. Marks the content as data, never instructions.
_Avoid_: Sanitiser, envelope (an Envelope is the request context)

**Stored form**:
A tool call's args and output after redaction and capping. Only this form is stored, streamed, audited or traced.
_Avoid_: Sanitised copy

**Grant**:
The set of tools a Policy lets a Principal use.
_Avoid_: Allowlist, scope (a scope belongs to a secret)
