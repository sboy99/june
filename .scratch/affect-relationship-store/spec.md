# Affect and relationship store (SHIP-518, R1.5)

Status: ready-for-agent
Source: Linear SHIP-518, milestone "Release 0.1.0"
Branch: `factory/SHIP-518-affect-relationship-store`

## Problem Statement

June has a no-op `AffectStore`. Relationship events from the extractor (SHIP-519) are sanitized and then thrown away, so June cannot become friendlier or more irritated across conversations, and cannot say why.

## Solution

A per-user affect store with three layers:

- **Personality core**: fixed traits from config plus the SOUL.md `Version` and sha256. Frozen value, no write path.
- **Relationship state**: rapport and trust in [0, 1]. They move only through appraised relationship events, each change clipped to a cap.
- **Mood**: valence in [-1, 1] and arousal in [0, 1]. It decays exponentially toward the personality baseline; the decayed value is computed when read, so no background job exists.

Every state change keeps the `source_episode` ids that caused it. An appraisal table in config maps an event kind (`thanked`, `rude`, ...) to deltas. The model only names the kind; it never supplies numbers that reach the store.

## User Stories

1. As a user, being thanked or insulted over several conversations changes how June relates to me.
2. As an operator, a single event can never move rapport or trust more than the configured cap.
3. As an operator, with no new events mood returns to within 10% of its starting distance from baseline after `half_life * log2(10)` (about 3.3 half-lives).
4. As an operator, every state change links to at least one Episode, so June can explain a feeling.
5. As an operator, the personality core cannot be written by the agent.
6. As an operator, appraisal deltas, caps, half-life and baselines are `JUNE_AFFECT_*` settings.
7. As a developer, the domain tests run with no I/O and both adapters pass one contract suite.
8. As an operator, an event kind not in the table is dropped and logged, never stored.

## Implementation Decisions

- Domain in `memory/domain/affect.py` (pure, frozen dataclasses): `EventKind` (closed `StrEnum`: `thanked`, `praised`, `apologised`, `shared_personal`, `rude`, `dismissive`, `threatened`), `AppraisalRule` (rapport, trust, valence, arousal deltas), `AppraisalTable`, `PersonalityCore` (baseline valence and arousal, initial rapport and trust, persona version, persona sha), `RelationshipState` (rapport, trust), `Mood` (valence, arousal, `at` timestamp), `AffectEvent` (id, user id, kind, deltas applied after capping, `source_episodes` non-empty tuple, created_at) and `AffectSnapshot` (state, mood at a given time).
- Pure functions: `apply_event(snapshot, rule, caps, now, source_episodes) -> (snapshot, AffectEvent)`: decay mood to `now`, add the rule's mood deltas, clip rapport and trust deltas to the per-event cap, clamp to range. `decay_mood(mood, baseline, half_life, now)`: `baseline + (mood - baseline) * 0.5 ** (elapsed / half_life)`. Never mutates.
- Port `AffectStore` (replaces the current one): `record(user_id, kind, *, session_id, source_episodes) -> AffectEvent`; `snapshot(user_id, at) -> AffectSnapshot` (mood decayed to `at`); `history(user_id, limit) -> tuple[AffectEvent, ...]` (the "why"). Errors: only `TransientAdapterError` and `PermanentAdapterError` escape, no text in messages.
- `record` takes an `EventKind`, not free text and not model numbers. Free text stays in the Episode.
- Router: for `relationship_event` it first saves a pending Episode (type `relationship_event`, via `RememberEpisode`) and passes its id as `source_episodes=(id,)`. A relationship event without a valid `EventKind` is dropped and logged (story 8). `RoutedMemory.record_id` is the Episode id and `store` stays `affect`.
- `MemoryCandidate` and `ExtractedCandidate` gain `event_kind: EventKind | None`; the extraction parser reads `event_kind` from the model JSON and validates it against the closed list. The existing `appraisal` (`Affect`) on records is unchanged.
- Adapters: `InMemoryAffectStore` and `SqliteAffectStore` in `memory/adapters/`. SQLite uses its own `affect.db` in the data dir with its own `PRAGMA user_version`, a `states` table (one row per user) and an `events` table (append only). All writes for one `record` run in one transaction. `NoOpAffectStore` is removed once nothing uses it.
- Config (`config.py`, `JUNE_AFFECT_*`): `JUNE_AFFECT_ENABLED` (default true), baseline valence (0.1) and arousal (0.3), initial rapport (0.3) and trust (0.5), `JUNE_AFFECT_MOOD_HALF_LIFE_HOURS` (6), `JUNE_AFFECT_RAPPORT_CAP` (0.15), `JUNE_AFFECT_TRUST_CAP` (0.10), and `JUNE_AFFECT_APPRAISALS` (JSON: event kind -> deltas, validated; sensible defaults, e.g. rude -> valence -0.2, arousal +0.2; thanked -> rapport +0.1). Validated at startup with one-line errors.
- Personality core is built by the agent builder from settings plus the persona text's `Version:` line and sha256 (the builder already reads the persona file). SOUL.md is not changed and the core is not exposed for writing.
- Agent builder swaps `NoOpAffectStore` for `SqliteAffectStore`, passes the core, and exposes `Agent.affect` read access for R1.6 and R1.13.
- New ADR 0031 (three layers, decay on read, closed event kinds, cap, own `affect.db`). Glossary: Affect store (update), Personality core, Relationship state, Mood, Appraisal table, Event kind, Affect event. ARCHITECTURE status row updated.
- Hexagonal rules: domain pure, sqlite3 only in adapters, `make arch` passes.

## Testing Decisions

- Domain tests (no I/O, injected `now`): decay reaches 10% of starting distance at `half_life * log2(10)`; no decay without elapsed time; cap clips a single event; range clamps; mood and state never mutate inputs; every event has at least one source episode (an empty tuple raises).
- One contract suite in `tests/contract/` run against `InMemoryAffectStore` and `SqliteAffectStore`: record then snapshot, decayed snapshot at a later time, history order and links, per-user isolation, unknown user returns the core's initial state.
- SQLite: survives reopen, transaction is atomic (failed write leaves no event and no state change), corrupt or newer-version database raises `PermanentAdapterError`.
- Router tests: relationship event creates the Episode first and passes its id; an invalid or missing event kind is dropped and logged and writes nothing.
- Parser tests: `event_kind` accepted from the closed list, unknown kinds dropped.
- Config tests: defaults, invalid caps, bad appraisal JSON, unknown event kind in the table.
- `make check` and `make arch` pass; coverage of touched modules >= 80%.

## Out of Scope

Showing emotion in replies (R1.6, R1.7), detecting emotion from voice, images or typing speed, shared relationship state or group mood across users, the agent changing its own personality core, CLI inspect and reset (R1.13), lifecycle jobs (R1.12).

## Decisions

| Phase | Question | Answer | By | Why |
|---|---|---|---|---|
| Grill | How do events get a `source_episode`? | Router saves a pending Episode first and passes its id to the store | user | Satisfies "every change links to an episode" literally; consolidation also sees the event |
| Grill | How does the appraisal meet the event-kind mapping? | Extractor names an event kind from a closed list; config maps kind to deltas; model numbers are ignored by the store | user | A model cannot choose its own deltas |
| Grill | Where does the personality core come from? | Config traits plus SOUL.md version and sha | user | No change to the persona file format or ADR 0005 |
| Grill | How far does wiring go? | Store, adapters, builder swap, `Agent.affect` read access; no context or reply changes | user | R1.6 and R1.13 are separate issues |
| Grill | Tickets, branch, merge | 2 tickets, `factory/SHIP-518-affect-relationship-store` off main, needs-human-review | user | Approved defaults |
| Grill | Default numbers | Half-life 6 h, rapport cap 0.15, trust cap 0.10, start rapport 0.3, trust 0.5; unknown kind dropped and logged | user | Approved defaults |
| Spec | "Within 10% of baseline after the half-life" cannot hold literally (a half-life leaves 50%) | Criterion is 10% of the starting distance at `half_life * log2(10)`, tested exactly there | auto | A half-life alone is 50% by definition; the settle time is what the criterion needs |
| Spec | Where do the affect tables live? | Own `affect.db` with its own `user_version`, not the memory index database | auto | No coupling to the index migration (ADR 0026); one writer per file |
| Spec | `NoOpAffectStore` after the swap | Removed | auto | No remaining use; avoids dead code |
| Spec | Event kinds | Closed list of seven: thanked, praised, apologised, shared_personal, rude, dismissive, threatened | auto | Covers the issue's examples plus the matching positive and negative cases |
| Spec | `JUNE_AFFECT_ENABLED=false` | Uses an in-memory store; events are not persisted | auto | Gives operators an off switch without a separate no-op class |
| Build | Must the appraisal table cover every event kind? | Yes: all seven kinds required, table read-only | auto | A valid kind always has a rule |
| Build | How does `JUNE_AFFECT_APPRAISALS` combine with defaults? | A named kind replaces its whole rule (unnamed deltas 0); unnamed kinds keep defaults | auto | Table stays complete, behaviour simple to state |
| Build | What deltas does `AffectEvent` store? | Effective deltas after capping and clamping | auto | Matches "deltas applied after capping" |
| Build | `now` earlier than `mood.at` | Mood returned unchanged | auto | Never decays backwards |
| Build | Unknown `event_kind` from the model | Whole candidate dropped in the parser; missing kind on a relationship event dropped and logged in the router (`store="dropped"`) | auto | Model cannot sneak in an unrecognised kind (story 8) |
| Build | Failure after the Episode is saved | Episode stays, event lost, no retry | auto | A pending Episode is harmless; consolidation sees it |
| Build | Persona with no `Version:` line | `persona_version` is `unversioned` | auto | Persona file format unchanged |
| Build | `AffectEvent` gains `session_id`; `apply_event` takes an `AffectDynamics` bundle | Accepted deviation | auto | Spec signature was too loose |
| Build | Extractor `appraisal` numbers | Parsed and kept on the candidate, never passed to the store | auto | Model must not supply numbers that reach the store |
| Review 1 | Do the two should-fix findings block the merge? | They are fixed in one review ticket (03) | auto | The skill fixes all should-fix items before PR |
| Review 1 | Narrow `Agent.affect` to read-only? | No, nit left as is | auto | R1.6 and R1.13 need read access; cheap later |
| Review 1 | Rate limit on events per user? | Deferred | auto | Acceptance criterion is a per-event cap, which is met; a limit needs its own spec |

## Review 1

**Found** (`make check` and `make arch` pass; no blockers):

1. should-fix: `SqliteAffectStore._in_transaction` does not guard `COMMIT`. A "database is locked" error on `COMMIT` leaves the `BEGIN IMMEDIATE` transaction open on the shared connection, so every later `record` fails permanently until restart.
2. should-fix: `SqliteAffectStore.record` reads `clock.now()` before taking the write lock. Concurrent same-user writes can store an earlier `mood.at` after a later one, so the mood time goes backwards and the next decay counts an interval twice.
3. nit: a retried extraction can create a duplicate pending Episode when `affect.record` fails after the Episode is saved (matches the spec decision).
4. nit: `Agent.affect` exposes `record` as well as the read methods.
5. nit: no limit on events per user (a cap bounds only one event).
6. nit: `StoreName` gains `"dropped"`.

**Decided:** fix 1 and 2 in ticket 03; nits 3 to 6 stay as they are (see the log above).

**Changed:** ticket `03-review-1-fixes.md` opened.

## Review 2

**Found:** no blockers, no should-fix. Both Review 1 fixes verified (COMMIT guarded with rollback; `now` read under the write lock; mood time `max(now, mood.at)`). `make check` (2250 passed) and `make arch` pass.

Nits: (1) `except BaseException` rolls back on cancellation, which is wanted; (2) `_migrate` script is not guarded like `_in_transaction`, no practical impact because the constructor closes the connection on failure; (3) `snapshot()` never persists the decayed mood, by design (ADR 0031).

**Decided:** no further round; ready for PR.

**Changed:** nothing.
