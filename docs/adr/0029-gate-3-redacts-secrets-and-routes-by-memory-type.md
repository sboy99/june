# ADR 0029: Gate 3 redacts secrets and routes writes by Memory type

- Status: accepted

## Context
Gate 3 (the Memory-write gate) denied any text holding a secret, so one leaked token made a whole write fail. Every approved write also ended up in the same place, whatever its Memory type. ADR 0011 makes the Gates fail closed on a checker error. The secrets-deny comes from `SecretClassifier` and the Gate table in `docs/ARCHITECTURE.md`, not from 0011.

## Decision
`MemoryWriteGate.sanitize(text)` first runs a Gate 3 local pass: after a sensitive key (`password`, `token`, `api_key`, `secret`, `authorization`, `cookie`, also `passwd`, `pwd`, `private_key`, and compound names such as `client_secret` or `aws_secret_access_key`) and `:` or `=`, the whole value is redacted: the rest of the line (so `Authorization: Basic <b64>` leaves nothing), the next non-empty line when the value is empty, or a quoted value up to its closing quote. The key list is shared with `june.observability.redaction`. It then applies the log redaction patterns (`june.observability.redaction`, unchanged), then runs the existing classifier on the redacted text, so poisoning and injection are still denied, and a checker error still denies. Gate 3 redacts values that follow a sensitive key; it does not detect free-standing token shapes (`ghp_...`, `AKIA...`, `https://user:pass@host`), which pass unchanged. Detecting them is a follow-up. `check` is unchanged and still denies secrets (Skills and other callers). This does not supersede ADR 0011: fail-closed behaviour is unchanged. Only the `SecretClassifier` secrets-deny is bypassed for routed writes, by redacting first.

`MemoryRouter` (`memory/application/route.py`) sanitizes a `MemoryCandidate`, then stores it by Memory type: event and lesson as a pending Episode; fact and preference as a Fact at or above the Importance threshold, else as a pending Episode (Consolidation can promote it); relationship_event to the `AffectStore` port (a no-op adapter until R1.5). The threshold is `JUNE_ROUTE_IMPORTANCE_THRESHOLD`, default 0.7, in [0, 1]. Memory depends only on the `WriteGuard` port (which gained `sanitize`), so memory does not import safety; the agent builder wires the gate in. Each decision logs one `memory.route` line (the trace ID comes from the request context) with memory type, store, Importance and the text's size and hash, never the text.

## Consequences
A secret in a candidate becomes `[REDACTED]` instead of failing the write; the original is never stored or logged. The router is exposed on `Agent` but nothing calls it until the Extractor (R1.4); the remember tool is unchanged. The affect store keeps nothing until R1.5. TTL and provenance checks have no code today and are not added.

## Alternatives considered
Keep denying secrets (loses the rest of the candidate). Change `check` to redact (silently changes Skills, which must be stored verbatim). Put the router in safety (memory could not depend on it without breaking the layer contracts).
