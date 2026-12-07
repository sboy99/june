# SQLite in one file is the only store

june keeps sessions, memories, vectors (sqlite-vec), keyword search (FTS5), jobs, locks and the audit log in one SQLite file, `june.db`, via `bun:sqlite` in WAL mode. This gives cross-table transactions (a memory and its provenance commit together) and one-file backup, with no server to run. We accept one writer and one machine; moving to Postgres means new repository classes in `src/store` and nothing else, because only `src/store` may touch SQL.

## Considered Options

- Postgres with pgvector: better concurrency, but a server to run and operate for a single-user agent.
- A separate vector database: a second store to keep consistent with memory rows.
