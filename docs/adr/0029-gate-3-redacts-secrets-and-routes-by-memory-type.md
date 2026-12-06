# ADR 0029: Gate 3 redacts secrets and routes writes by Memory type

- Status: accepted

## Context
Gate 3 (the Memory-write gate) denied any text holding a secret, so one leaked token made a whole write fail. Every approved write also ended up in the same place, whatever its Memory type. ADR 0011 says the `memory_write` Gate denies on a checker error and, through the secret classifier, on a secret.

## Decision
`MemoryWriteGate.sanitize(text)` redacts secrets with the log redaction patterns (`june.observability.redaction`), then runs the existing classifier on the redacted text, so poisoning, injection and any secret the patterns miss are still denied, and a checker error still denies. `check` is unchanged and still denies secrets (Skills and other callers). This supersedes only the secrets-deny part of ADR 0011 for routed writes; fail-closed behaviour stays.

`MemoryRouter` (`memory/application/route.py`) sanitizes a `MemoryCandidate`, then stores it by Memory type: event and lesson as a pending Episode; fact and preference as a Fact at or above the Importance threshold, else as a pending Episode (Consolidation can promote it); relationship_event to the `AffectStore` port (a no-op adapter until R1.5). The threshold is `JUNE_ROUTE_IMPORTANCE_THRESHOLD`, default 0.7, in [0, 1]. Memory depends only on the `WriteGuard` port (which gained `sanitize`), so memory does not import safety; the agent builder wires the gate in. Each decision logs one `memory.route` line (the trace ID comes from the request context) with memory type, store, Importance and the text's size and hash, never the text.

## Consequences
A secret in a candidate becomes `[REDACTED]` instead of failing the write; the original is never stored or logged. The router is exposed on `Agent` but nothing calls it until the Extractor (R1.4); the remember tool is unchanged. The affect store keeps nothing until R1.5. TTL and provenance checks have no code today and are not added.

## Alternatives considered
Keep denying secrets (loses the rest of the candidate). Change `check` to redact (silently changes Skills, which must be stored verbatim). Put the router in safety (memory could not depend on it without breaking the layer contracts).
