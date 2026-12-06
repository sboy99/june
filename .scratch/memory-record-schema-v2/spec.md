# Memory record schema v2

Source: Linear SHIP-515 (R1.1). Branch: `factory/SHIP-515-memory-record-schema-v2`.

## Goal
Every memory record (Fact and Episode) can carry what the new memory layer needs: a type, importance, confidence, optional affect, supersession link, source episode, last-accessed time and a required session id. Existing databases migrate forward without data loss.

## Scope
- `memory.domain`: `Fact` and `Episode` gain `session_id` (required), `type` (`MemoryType`: fact, preference, event, relationship_event, lesson), `importance` and `confidence` (floats in [0, 1]), `affect` (optional frozen `Affect`: valence in [-1, 1], arousal in [0, 1], rapport_delta in [-1, 1]), `supersedes` (optional id), `source_episode` (optional id), `last_accessed` (UTC datetime). Defaults for new objects: type=fact, importance=0.5, confidence=1.0, affect=None, supersedes=None, source_episode=None, last_accessed=created_at.
- Pure rules, tested with no I/O: ranges, non-blank ids, a record cannot supersede itself, `supersedes` and `superseded_by` cannot name the same id as the record, `last_accessed` not before `created_at`, `user_id` and `session_id` non-blank.
- `sqlite_index`: serialise and read the new fields; versioned in-place migration via `PRAGMA user_version` run when the database opens. Old rows get type=fact, importance=0.5, confidence=1.0, affect=None, supersedes=None, source_episode=None, session_id=`legacy`, last_accessed=created_at. Idempotent. Extend the read-only `facts` and `episodes` views.
- Write paths (`RememberFact`, `RememberEpisode`, Consolidation, the `remember` tool wiring in `agent.py`) pass the real session id to new records.
- Update `VectorIndex` port docs and `tests/contract/test_vector_index_contract.py`; add migration tests (copy of an old-format database, run twice).
- Docs: glossary entries for the new terms, ARCHITECTURE status note, short ADR 0026 on the versioned migration.

## Non-goals
Extraction or scoring (R1.2, R1.3), changing the embedding model or re-embedding, a new storage engine.

## Acceptance
- Migration on a copy of an old-format database loses no data and a second run changes nothing.
- `user_id` and `session_id` are required on every record.
- Contract tests pass for every memory adapter.
- `make check` and `make arch` pass.

## Decisions
- Both Fact and Episode carry the v2 fields (user approved).
- Old rows: session_id=`legacy`; confidence=1.0 (user approved).
- Migration is in-place, versioned with `PRAGMA user_version` (user approved).
- `supersedes` is the backward link and `superseded_by` stays the forward link; the supersede flow sets both.
- One ticket: the model, storage and write paths cannot be verified apart.
- Classification: needs-human-review (data model, migration, ADR).
