# ADR 0026: Versioned in-place migration of the SQLite memory index

- Status: accepted

## Context
Memory record schema v2 adds fields to every Fact and Episode (session id, type, importance, confidence, affect, supersession link, source Episode, last accessed). Users already hold databases written in the original format, and the index keeps each record as JSON in `entries.item_json`, so no column has to change. The database had no version marker.

## Decision
The SQLite vector index migrates in place when it opens, tracked by `PRAGMA user_version`. The original format is version 1 (a stored 0 is read as 1); schema v2 is version 2. Each step runs in one `BEGIN IMMEDIATE` transaction that rewrites `item_json` and sets the version, so a failure leaves the database as it was. A database already at the current version is not written to. A database with a higher version than the code knows is refused with a `PermanentAdapterError`. Old rows get `session_id` `legacy`, type `fact`, importance 0.5, confidence 1.0, no affect, no links and `last_accessed` equal to `created_at`. Each step only adds fields that are missing, so it is idempotent. The read-only `facts` and `episodes` views are recreated on every open and expose the new fields. Vectors and Embedder identity are never touched.

## Consequences
Later schema changes add a step and bump the version. No backup file is made; the transaction is the safety net. A record written by newer code cannot be opened by older code (by design). Other adapters of `VectorIndex` own their own migration.

## Alternatives considered
A separate migration command (operators would forget it, and old code would read new rows wrongly); new SQL columns (the application reads the JSON, so they would only duplicate it); a copy-and-swap rebuild (needless for a rewrite of one column).
