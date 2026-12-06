# ADR 0030: Automatic memory extraction after each answered Turn

- Status: accepted

## Context
June stored memory only through the `remember` tool and Consolidation at the end of a Session. It never decided on its own, right after a Turn, what was worth keeping, and it could not tell that "moved to Pune" replaces "lives in Delhi". ADR 0029 added the `MemoryRouter` and Gate 3 `sanitize` with no caller.

## Decision
`MemoryExtractor` (`memory/application/extract.py`) runs after each answered Turn (stop `answered` or `truncated`; never `safety_denied` or errors), in the background and off the reply path. `ChatService` hands the Turn to `TurnExtraction` (runtime), which starts one task per Turn under the trace ID of the request and runs the tasks of one user one after another, like the Session closer. Only the user message and the reply are passed on; tool results never are.

One `Extractor` call per Turn does proposing and reconciling together: the port `memory.ports.Extractor.propose(exchange, similar)` gets the exchange and the top 5 similar active records (Recall's hybrid search) and returns candidates, each with an action: ADD, UPDATE, SUPERSEDE or NOOP. The offline default `NoOpExtractor` proposes nothing; `OpenAICompatibleExtractor` calls an OpenAI-compatible endpoint (`JUNE_EXTRACTOR_PROVIDER=none|openai`, `JUNE_EXTRACTOR_MODEL`; key and URL default to the summarizer's).

The model output is data, not instructions. The prompt fences the exchange and the similar records as quoted data with a random per-call tag suffix. The answer is parsed as JSON and every field is validated; an invalid or unknown-action candidate is dropped, candidates below confidence 0.5 are dropped and at most 5 per Turn are kept. A target id that is not among the supplied similar Facts is ignored (treated as ADD). Every write passes Gate 3: ADD goes through `MemoryRouter`; UPDATE and SUPERSEDE of a fact or preference with a Profile key or a known target use `sanitize` and then `RememberFact`, which marks the old Fact superseded (it is kept). A denied candidate (poisoning, injection) is dropped. `AffectStore.record` gained an optional `affect` so a relationship event keeps its appraisal.

A failed extraction is retried once, then logged and dropped. It never reaches the reply or the Session. Logs carry counts per action and the exchange size and hash, never the text.

## Consequences
June keeps stated facts, plans, corrections and preferences without being told to, and corrections supersede old Facts. The cost is one small-model call per answered Turn when the provider is `openai`; with `none` nothing changes. The adapter calls the OpenAI SDK directly, as the summarizer does, because `memory` and `llm` are independent layers and cannot import each other. A permanent failure (such as invalid JSON) is retried too, which costs one extra call. `Recall` marks the similar records as accessed.

## Alternatives considered
Two calls (propose, then reconcile): dearer and slower for no gain in a small candidate set. Extracting inline before the reply: adds latency and lets a failure reach the user. Trusting model-supplied ids: a planted id could supersede any record, so unknown ids become ADD.

## Review 1 notes
- The similar-record lookup runs once per Turn, outside the retry loop, without touching `last_accessed` (`Recall.execute(touch=False)`); with `JUNE_EXTRACTOR_PROVIDER=none` no extraction is wired at all. This replaces the earlier "Recall marks the similar records as accessed" consequence.
- A model-supplied `profile_key` is sanitized (lowercase, `[a-z][a-z0-9_]*`, at most 40 characters) and used only when it matches the key of a similar Fact recalled for this exchange or is in `ALLOWED_PROFILE_KEYS`; otherwise the candidate is stored as ADD without a key, so a model cannot supersede an unrelated Fact by key.
- `TurnExtraction` keeps at most 3 waiting tasks per user (the oldest is dropped and logged) and removes a user's lock when no task is left.
- Known gap: the replace path (UPDATE/SUPERSEDE) skips the importance threshold that ADD goes through.
- Known gap: the raw exchange (user message and reply) is sent unredacted to the extractor endpoint.

## Review 2 notes
- An allow-listed `profile_key` that matches no recalled Fact may supersede only an active Fact whose `source` is `extractor`; if a Fact from another source holds the key, the candidate is stored as ADD without the key.

## Update (SHIP-518, ADR 0031)
`AffectStore.record` no longer takes `affect`: it takes a closed `EventKind` and the source Episode ids. Candidates carry an optional `event_kind` (read and validated by the extraction parser); the appraisal numbers stay on the candidate and are not used by the store.
