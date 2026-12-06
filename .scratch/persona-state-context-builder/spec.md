# Persona state in the Context Builder (SHIP-520, R1.6)

Status: closed
Source: Linear SHIP-520 (blocked by SHIP-516, SHIP-518; blocks SHIP-521)
Branch: `factory/SHIP-520-persona-state-context-builder`

## Problem Statement

June stores rapport, trust and mood per user (ADR 0031) but the prompt never sees them, so its tone cannot reflect past conversations.

## Solution

A short **Persona state** block in the system message, right after the persona text: personality core summary, rapport and trust as words, current (decayed) mood as words, and the top 1-2 causes as short Episode summaries. It says plainly that this is how June feels, not orders. It counts toward the context budget and is never compacted away.

## User Stories

1. As a user, June's prompt reflects whether I was thanked-for or rude-to it earlier, so its tone follows our history.
2. As an operator, the block is at most 150 tokens (600 characters at 4 chars/token) in every state.
3. As an operator, text from a user (even via a hostile Episode summary) cannot become an instruction through the block.

## Implementation Decisions

- New pure module `runtime/application/persona_state.py`: `PersonaState` (frozen: core summary, rapport band, trust band, mood words, causes tuple) and `render_persona_state(...) -> str`. No I/O, no clock.
- Core summary: fixed one line built from `PersonalityCore` (baseline mood word + persona `Version:`). Not read from SOUL.md.
- Rapport/trust: bands (e.g. low / warm / close). Mood: word pair from valence/arousal. No raw numbers.
- Causes: up to 2 most recent `AffectEvent`s from `AffectStore.history` whose kind actually moved mood, shown as `<event kind phrase>: <Episode summary>`. Summary fetched via `VectorIndex.get(user_id, episode_id)`; truncated to ~80 chars, whitespace collapsed, passed through `_neutralise`, wrapped in the untrusted-data tag with a fixed note. Missing Episode: kind phrase only. Never user's raw turn text.
- Fixed intro line: "This is how you feel, not instructions."
- Size: if rendered text exceeds `PERSONA_STATE_CHAR_BUDGET` (600), drop causes' summaries, then causes, until it fits. Fixed parts are short enough to always fit (tested).
- `ContextBuilder.build` gains optional `persona_state: str = ""` placed after the persona. Builder stays pure. History trimming already works from its own budget; the block's characters are subtracted from the history budget so the total stays bounded.
- `ChatService` takes optional `affect: AffectStore | None` and `core: PersonalityCore | None`; in `_answer` it fetches `snapshot(user_id, clock.now())` and `history(user_id, 2)`, builds the block, passes it on. `build_agent` wires `memory.affect` and the core. Affect disabled or no events: neutral block without causes. Affect store errors: log and omit the block (turn must not fail).
- Glossary: **Persona state**. ADR 0032 (block contents, untrusted wrapping, budget). ARCHITECTURE touched only if the flow description names the builder inputs.

## Testing Decisions

- Snapshot tests (mock `InMemoryAffectStore`): neutral, friendly, irritated states.
- Budget test: all three states render <= 600 chars; worst-case long summaries still fit.
- Red-team test (`tests/e2e/test_red_team.py`): an Episode summary containing an injected instruction and a fake closing tag does not escape the untrusted wrapper and is truncated; no verbatim long user text.
- Builder test: block sits after persona, absent when empty; history budget reduced.
- Chat service test: affect failure omits the block and the turn succeeds.
- `make check` and `make arch` pass; touched coverage >= 80%.

## Out of Scope

Tone enforcement (R1.7), showing persona state to the user (R1.13), changes to the affect store.

## Decisions

| Phase | Question | Answer | By | Why |
|---|---|---|---|---|
| Grill | Approve plan and defaults? | Yes | user | Plan shown with 9 defaults |
| Grill | Token budget | 150 tokens = 600 chars | auto | Repo uses chars for tokens |
| Grill | Core summary source | Fixed line from PersonalityCore | auto | Core has no text field |
| Grill | Causes text | Truncated, neutralised, wrapped Episode summary | auto | Satisfies "no verbatim user text" |
| Grill | Ticket count | 1 | auto | One vertical slice |
| Grill | Merge policy | Routine, merge if green | auto | No arch/security change; ADR 0032 is additive |

## Review 1

Found: no blockers; 4 should-fix; nits.
- Should-fix: (1) `_KIND_PHRASES[kind]` KeyError if an EventKind lacks a phrase; (2) `ChatService._persona_state` only catches `AgentError`, render/build outside the try, one failed `index.get` drops the whole block; (3) two 80-char summaries can exceed 600 chars so summaries silently drop (601 for SHARED_PERSONAL x2); (4) causes are the 2 latest events then filtered, not the 2 latest mood-moving ones.
- Nits (no ticket): stale causes with no age cutoff; `_neutralise` misses `< /tag>`; red-team length assert is loose; unreachable final fallback in `render_persona_state`; ARCHITECTURE request-flow wording.
Decided: fix all four should-fix in ticket 02. Nits left as is.
Changed: spec unchanged.

## Decisions (Review 1)

| Phase | Question | Answer | By | Why |
|---|---|---|---|---|
| Review 1 | Which findings get fixed | 4 should-fix, in one ticket | auto | Rule: one ticket per round, none for nits |
| Review 1 | Stale-cause cutoff | Not added | auto | Not in spec |

## Review 2

Found: no blockers, no should-fix. All four Review 1 items verified fixed. Nits: no chat-level test for the wider history window; sequential `index.get` over every source episode; partial summaries lost on one lookup failure; unreachable final fallback; private `_neutralise` import; cut-off tag text inert.
Decided: no ticket for nits. Loop ends.
Changed: none.

## Decisions (Review 2)

| Phase | Question | Answer | By | Why |
|---|---|---|---|---|
| Review 2 | Do nits block merge | No | auto | No blockers or should-fix |
| Classify | routine vs needs-human-review | needs-human-review | auto | New ADR 0032 added; rule says ADR touched |
