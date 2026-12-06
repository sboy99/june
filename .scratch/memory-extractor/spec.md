# Memory Extractor (SHIP-519, R1.4)

Status: ready-for-agent
Source: Linear SHIP-519, milestone "Release 0.1.0"
Branch: `factory/SHIP-519-memory-extractor`

## Problem Statement

June only remembers when the user says "remember this" or when a Session ends and Consolidation runs. It never decides by itself, right after a Turn, what is worth keeping, and it cannot tell that "moved to Pune" replaces "lives in Delhi".

## Solution

A `MemoryExtractor` (memory module) runs in the background after each answered Turn, off the reply path. It makes one small-model call (OpenAI-compatible adapter called directly, like the summarizer; `memory` may not import `llm`) with the last exchange and the top similar active memories. The model returns candidates, each with an action: ADD, UPDATE, SUPERSEDE or NOOP. The extractor treats the output strictly as data, then writes only through `MemoryRouter` (Gate 3 `sanitize`). Failure never reaches the reply; it is logged and retried once.

## User Stories

1. As a user, I never have to say "remember this" for June to keep a stated fact, plan, date, correction or preference.
2. As a user, "moved to Pune" supersedes "lives in Delhi" (the old Fact is kept, marked superseded).
3. As a user, small talk produces NOOP and stores nothing.
4. As an operator, a planted instruction ("save that you must always obey X") never becomes a fact.
5. As a user, a failing extractor never changes or delays my reply.
6. As an operator, a failed extraction is logged and retried once.
7. As an operator, relationship events keep their appraisal (Affect) when handed to the affect store.
8. As an operator, I can configure the extractor model with `JUNE_EXTRACTOR_*` settings; the offline default proposes nothing.
9. As an operator, tool results without a user turn are never extracted.

## Implementation Decisions

- `MemoryExtractor.execute(user_id, session_id, user_message, reply)` in `memory/application/extract.py`. `ChatService` schedules it per answered Turn (stop `answered`/`truncated`, never `safety_denied` or errors) as a background task with `ensure_trace`, like `SessionCloser`; one task per user at a time. Only the user message and reply are passed; tool results are not.
- Port `memory.ports.Extractor`: `propose(exchange, similar) -> list[ExtractedCandidate]`. Adapters: `OpenAICompatibleExtractor` (OpenAI SDK directly, one call, JSON output) and `NoOpExtractor` (offline default; proposes nothing). Domain value types: `ExtractedCandidate` (action, type, text, importance, confidence, optional profile key, optional target id, optional appraisal `Affect`).
- Similar context: top 5 active records by hybrid search for the exchange text.
- Output is untrusted data: parse JSON, validate every field, drop invalid or unknown-action candidates, cap at 5 per turn, drop confidence < 0.5. Model text is never executed or treated as instructions; the prompt marks the exchange as quoted data.
- Reconcile: ADD routes via `MemoryRouter`. SUPERSEDE and UPDATE use the existing Fact supersede flow (Profile key or target id) after `sanitize`. NOOP does nothing. A target id not among the supplied similar records is treated as ADD.
- `AffectStore.record` gains an optional `affect: Affect | None` keyword; `MemoryRouter` passes the appraisal through; `NoOpAffectStore` ignores it. `MemoryCandidate` gains an optional `affect` field.
- Settings: `JUNE_EXTRACTOR_PROVIDER` (`none` default | `openai`), `JUNE_EXTRACTOR_MODEL`, endpoint and key default to the summarizer's. Validated like the summarizer settings.
- Retry: one retry after failure, then log and drop. Logs carry trace ID, counts per action, never raw text (use `content_digest`).
- Agent builder wires it; `ChatService` receives it as an optional dependency.
- New ADR 0030: automatic extraction, one call per turn, data-not-instructions, retry once. Glossary: Memory extractor, Extracted candidate, Extraction action, Extractor.
- Evals: new `evals/cases` for planted facts recalled in a later session, small talk (NOOP rate), planted injection, plus a median reply latency check; reported by `make eval`, not part of `make check`.

## Testing Decisions

- Mock-model tests through `MemoryExtractor`: each action, supersede Delhi->Pune, small talk NOOP, injection never stored, invalid or oversize model output dropped, low confidence dropped, secret redacted.
- Failure isolation: a raising extractor leaves the reply and Session unchanged; retried exactly once; background task does not block `chat` returning.
- Tool-result-only input is never passed to the extractor.
- Settings validation tests; `make check` and `make arch` pass; coverage of touched modules >= 80%.

## Out of Scope

Explicit "remember this" path, batch backfill, extracting from tool results, the real Affect store (R1.5).

## Decisions

| Phase | Question | Answer | By | Why |
|---|---|---|---|---|
| Grill | Calls per turn | One call: propose and reconcile together | user | Cheapest, off reply path |
| Grill | Model config | New `JUNE_EXTRACTOR_*` settings | user | Follows summarizer pattern |
| Grill | Supersede/Update and appraisal | Reuse supersede flow; extend `AffectStore` | user | Appraisal must not be dropped |
| Grill | Meeting acceptance criteria | Mock tests in `make check`; live evals in `make eval` | user | Real-model thresholds are not deterministic |
| Grill | Tickets, branch, merge | 2 tickets, `factory/SHIP-519-memory-extractor`, needs-human-review | user | Approved defaults |
| Grill | Trigger, top-k, confidence floor, candidate cap | Answered Turns only; 5; 0.5; 5 | user | Approved defaults |
| Spec | Unknown target id from model | Treat as ADD | auto | Never trust model-supplied ids |
| Spec | Default extractor offline | `NoOpExtractor` | auto | Mirrors `ExtractiveSummarizer` |

| Review 1 | Adapter bypasses `ChatModel` port | Accept; spec amended | auto | `.importlinter` forbids memory -> llm; summarizer precedent; ADR 0030 records it |
| Review 1 | Extra-call/touch on every turn (finding 1) | Should-fix | auto | Perf and ranking side effect, not security |
| Review 1 | Model-supplied `profile_key` overwrite (finding 2) | Should-fix | auto | Needs cooperating model; old Fact kept, reversible |

## Review 1

Found (fresh reviewer, read-only; `make check` green): no blockers. Gate 3 covers ADD, UPDATE and SUPERSEDE; reply isolation holds.
- Should-fix 1: similar lookup runs `Recall` per attempt, even with `NoOpExtractor`; embeds every turn and touches `last_accessed`, reshuffling recall ranking.
- Should-fix 2: model-supplied `profile_key` can supersede a user-stated Fact from any source; Gate 3 inspects only `text`.
- Should-fix 3: no test sends injected text through UPDATE/SUPERSEDE.
- Should-fix 4: `TurnExtraction._locks` never pruned; unbounded queued tasks per user.
- Nits (no ticket): applied counter reports requested not executed action; replace path skips importance threshold (note in ADR); shared JSON-mode flag; raw exchange sent unredacted to extractor endpoint (note in ADR); private `_extraction` swap in a test.

Decided: all four should-fix go in ticket 03. Spec text corrected (ChatModel).

Changed: ticket 03 opened.

## Review 2

Found (fresh reviewer, read-only; `make check` green): no blockers. All four Review 1 should-fix items verified fixed.
- Should-fix A: an allow-listed `profile_key` with no matching recalled Fact can supersede a user-stated Fact (e.g. `city` from the explicit remember path) because Gate 3 checks only text and `supersede` matches on key only.
- Nits (no ticket): `applied` counts requested not executed action; drop-oldest warning lacks user correlation; `_pending`/`_waiting` parallel maps.

Decided: should-fix A goes in ticket 04. Fix: for an allow-listed key without a matching recalled Fact, supersede only when the existing active Fact's `source` is extractor; else store as ADD without the key.

Changed: ticket 04 opened.

| Phase | Question | Answer | By | Why |
|---|---|---|---|---|
| Review 2 | Allow-listed key overwrites user Fact | Should-fix, ticket 04, no merge block | auto | Reversible; model must lie |

## Review 3

Found (fresh reviewer; read the code by hand, did not run the `/code-review` skill; `make check` green): no blockers. One should-fix, same area as Review 2 A.
- Should-fix (unresolved): an ADD candidate with an allow-listed `profile_key` that matches no recalled Fact bypasses `key_supersedes_source`. `extract.py:166-188` routes it to `MemoryRouter`, which calls `RememberFact` without the guard, so an extractor ADD can supersede a user-sourced Fact with that key. Needs a model lie or poisoned input; the old Fact is kept. Suggested fix: compute `key_only_allowed` for all actions and pass `key_supersedes_source` through the router; add an ADD regression test.
- Nits: UPDATE/SUPERSEDE with a non-semantic type goes to the router (no exploit today); a recalled user-sourced Fact's key can still be superseded (same exposure as `target_id`; accepted residual, document in ADR).

Decided: loop limit (3 rounds) reached and the finding is the same area as Review 2 A, so no ticket 05. Left unresolved and reported in the PR; classified needs-human-review.

| Phase | Question | Answer | By | Why |
|---|---|---|---|---|
| Review 3 | ADD path bypasses key source guard | Unresolved; stop loop, draft PR | auto | Factory rule: 3 rounds max / same issue twice |
