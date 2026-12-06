# ADR 0031: Affect and relationship store

- Status: accepted

## Context
The `AffectStore` was a no-op, so relationship events from the extractor (ADR 0030) were sanitized and then thrown away. June could not become friendlier or more irritated over time, nor say why. The model must not choose its own numbers, and a state that cannot be explained is not useful.

## Decision
Per user, three layers:

- **Personality core** (`PersonalityCore`): mood baseline, starting rapport and trust, and the persona `Version:` and sha256. Built once by the agent builder from `JUNE_AFFECT_*` settings and the persona text (`agent_affect.py`); a frozen value with no write path. A persona without a `Version:` line reads as `unversioned`; `SOUL.md` is unchanged.
- **Relationship state**: rapport and trust in [0, 1], moved only by appraised events; each event's change is clipped to `JUNE_AFFECT_RAPPORT_CAP` / `JUNE_AFFECT_TRUST_CAP` before it is added, then clamped to range. They do not decay.
- **Mood**: valence in [-1, 1] and arousal in [0, 1]. It decays toward the baseline by `baseline + (mood - baseline) * 0.5 ** (elapsed / half_life)`. The decayed value is computed when read (`snapshot(user_id, at)`) and when an event is applied, so no background job exists. After `half_life * log2(10)` (about 3.3 half-lives) the distance to baseline is 10% of its start.

The model only names an **Event kind**, a closed `StrEnum` of seven (`thanked`, `praised`, `apologised`, `shared_personal`, `rude`, `dismissive`, `threatened`). The **Appraisal table** (code defaults, overridden per kind by `JUNE_AFFECT_APPRAISALS` JSON, validated at startup) maps a kind to the deltas. The extractor's `appraisal` numbers stay on the record and never reach the store. The extraction parser drops a candidate whose `event_kind` is not on the list; the router drops (and logs) a relationship event with no kind, and writes nothing.

The router saves a pending Episode (type `relationship_event`) first and calls `AffectStore.record(user_id, kind, session_id=..., source_episodes=(episode_id,))`. An `AffectEvent` must carry at least one source Episode, so every change can be explained from `history`. `RoutedMemory.record_id` is the Episode id and `store` is `affect`; a dropped event reports store `dropped`. Consolidation also sees the Episode.

`SqliteAffectStore` uses its own `affect.db` with its own `PRAGMA user_version` (not the memory index database, so ADR 0026 migrations are not coupled): a `states` table (one row per user) and an append-only `events` table. One `record` runs in one `BEGIN IMMEDIATE` transaction, so a failed write leaves neither an event nor a state change. A corrupt database or one with a newer version raises `PermanentAdapterError`; error text holds no user text. With `JUNE_AFFECT_ENABLED=false` the builder uses `InMemoryAffectStore` (events are not persisted) in place of the removed `NoOpAffectStore`. `Agent.affect` gives read access for later work (R1.6 reply style, R1.13 inspect and reset).

## Consequences
June keeps a per-user rapport, trust and mood across conversations and can show which Episodes caused each change. A bad or hostile model cannot move rapport by more than the cap per event, nor invent a kind. The cost is one more SQLite file in the data directory and one extra Episode per relationship event.

An override in `JUNE_AFFECT_APPRAISALS` replaces the whole rule of a kind (unnamed deltas become 0); kinds it does not name keep their defaults, so the table is always complete. The recorded event deltas are the amounts actually applied after capping and clamping, measured from the decayed mood. If `record` fails after the Episode is saved, the Episode stays (consolidation will see it) and the event is lost; the router does not retry.

## Alternatives considered
Storing affect inside the memory index database (couples it to ADR 0026 and its single writer); letting the model supply deltas (a model could choose its own rapport); a background decay job (needless, decay is a pure function of elapsed time); keeping `NoOpAffectStore` for the off switch (dead code next to an in-memory adapter).
