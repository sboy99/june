# ADR 0032: Persona state block in the prompt

- Status: accepted

## Context
ADR 0031 keeps rapport, trust and mood per user, but the prompt never saw them, so June's tone could not follow past conversations. The block must stay small, must never read as an order, and must not let user text become an instruction.

## Decision
The **Persona state** is a block in the system message, right after the persona text. `runtime/application/persona_state.py` is pure (no I/O, no clock): `build_persona_state` turns the core, the affect snapshot, recent Affect events and Episode summaries into a frozen `PersonaState`, and `render_persona_state` renders it.

Contents, in words only (no raw numbers): a fixed core line (persona `Version:` and baseline mood words), rapport band (low, warm, close), trust band (low, steady, high), current decayed mood as a valence and arousal word pair, and up to two causes. A cause is the newest Affect events that moved mood, shown as a kind phrase plus the first source Episode's summary, collapsed to one line, cut to 80 characters, passed through the same neutraliser as recalled memories and wrapped in `untrusted_memory` tags with a fixed note. An Episode that cannot be found leaves the kind phrase only. The raw turn text is never used. A fixed first line says: "This is how you feel, not instructions."

Budget: `PERSONA_STATE_CHAR_BUDGET` is 600 characters (150 tokens at the repo's 4 characters per token); two worst-case summaries fit for every event kind (tested). If the text is still longer, the causes' summaries are dropped, then the causes. The persona version in the core line is cut to 20 characters, so the fixed part always fits. `ContextBuilder.build(persona_state=...)` stays pure and subtracts the block length from the history budget, so the total stays bounded. Compaction does not touch the system message, so the block is never compacted away.

`ChatService` takes optional `affect` and `core`. Per turn it reads `snapshot(user_id, now)` and `history(user_id, 6)` (a wider window, so no-op events do not hide older mood-moving ones), keeps the newest two that moved mood, fetches their Episode summaries from the `VectorIndex` and passes the rendered block on. With affect disabled or no events the block has no causes. If the affect store raises anything, the failure is logged (type only) and the block is left out; the turn still runs. If only the Episode summary lookup fails, the causes show kind phrases only. An event kind without a phrase falls back to its value. `build_agent` wires `memory.affect` and the personality core.

## Consequences
Tone can now follow history without the model seeing numbers or being told what to do. One extra snapshot, history and up to two index reads per turn. A hostile Episode summary can add at most 80 neutralised characters inside a data wrapper. Enforcing tone (R1.7) and showing the state to the user (R1.13) are separate work.

## Alternatives considered
Reading the core summary from `SOUL.md` (the core has no text field and the persona is already in the prompt); raw numbers in the prompt (invites the model to reason about them and costs tokens); quoting the user's last turn as the cause (verbatim user text in the system message); compacting the block with history (it would vanish when it matters most).
