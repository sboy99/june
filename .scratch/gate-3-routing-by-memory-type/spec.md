# Gate 3 routing by memory type (SHIP-517, R1.3)

Status: ready-for-agent
Source: Linear SHIP-517, milestone "Release 0.1.0"
Branch: `factory/SHIP-517-gate-3-routing-by-memory-type`

## Problem Statement

Gate 3 checks text before it is stored, but every approved write ends up in the same place. A "relationship event" and a one-off "event" are stored like a durable fact, and a secret in a candidate makes the whole write fail instead of being cleaned.

## Solution

A `MemoryRouter` (memory module) takes an approved candidate and sends it to a store by its Memory type. Gate 3 gains `sanitize`, which redacts secrets and still denies poisoning and injection. Every routing decision is logged with the trace ID.

| Memory type | Importance | Store |
|---|---|---|
| event | any | episodic (pending Episode) |
| fact, preference | >= threshold | semantic (Fact, fast path) |
| fact, preference | < threshold | episodic (pending Episode) |
| relationship_event | any | affect store (`AffectStore` port, no-op adapter until R1.5) |
| lesson | any | episodic (pending Episode) |

## User Stories

1. As an operator, I want an event stored as a pending Episode.
2. As an operator, I want a fact or preference at or above the Importance threshold stored straight as a Fact.
3. As an operator, I want a fact or preference below the threshold stored as a pending Episode so Consolidation can promote it.
4. As an operator, I want a relationship event handed to the affect store, which is a no-op until R1.5.
5. As an operator, I want a lesson stored as a pending Episode.
6. As an operator, I want a secret in a candidate redacted before it reaches any store.
7. As an operator, I want poisoning and injection phrases still denied, and nothing stored.
8. As an auditor, I want every routing decision logged with the trace ID, store, type and Importance, never the raw text.
9. As an operator, I want the P4.7 red-team set to keep passing.

## Implementation Decisions

- `MemoryWriteGate.sanitize(text) -> str`: redacts secrets with the log redaction patterns, then runs the existing classifier on the redacted text, so poisoning and injection are still denied. It redacts values that follow a sensitive key and does not detect free-standing token shapes (`ghp_...`, `AKIA...`, URL credentials); that is a follow-up. `check` stays unchanged (Skills and existing callers).
- `memory.ports.WriteGuard` gains `sanitize`. `memory.ports.AffectStore` (new port): `async record(user_id, text, *, session_id) -> None`. `NoOpAffectStore` adapter in `memory/adapters`.
- `RememberFact` and `RememberEpisode` accept optional keyword `type` and `importance` and set them on the record. Defaults unchanged.
- `MemoryRouter` in `memory/application/route.py`: `execute(MemoryCandidate) -> RoutedMemory`. `MemoryCandidate` and `RoutedMemory` are frozen dataclasses in `memory/domain`. The router sanitizes first, then routes.
- Importance threshold: setting `JUNE_ROUTE_IMPORTANCE_THRESHOLD`, default 0.7, validated in [0, 1].
- Logging: one `memory.route` log line per decision with `trace_id`, memory type, store, importance, text size and hash only.
- The agent builder builds the router and exposes it on `Agent`. Nothing calls it yet; the Extractor (R1.4) will. The remember tool is unchanged.
- New ADR: Gate 3 redacts secrets instead of denying them; supersedes only the secrets-deny part of ADR 0011. Glossary: Memory router, Affect store, Importance threshold.
- TTL and provenance checks named in the issue have no code today; they are not added.

## Testing Decisions

- One test per memory type through `MemoryRouter` with in-memory fakes, checking which store received it.
- A planted secret in a fact candidate: the stored Fact holds the placeholder, never the secret.
- Poisoning candidate: denied, nothing stored.
- Threshold boundary (equal goes to semantic). Log line carries the trace ID.
- The red-team suite is rerun unchanged. `make check` passes; coverage of touched modules at least 80%.

## Out of Scope

The Extractor (R1.4), the real affect store (R1.5), new redaction rules, TTL and provenance, changing the remember tool.

## Decisions

| Phase | Question | Answer | By | Why |
|---|---|---|---|---|
| Grill | Secret in a candidate: deny or redact? | Redact, then store | user | Matches the acceptance criterion |
| Grill | Fact/preference below threshold, and threshold value | Episodic, 0.7 | user | Consolidation can promote later |
| Grill | Type to store mapping, `lesson` | event/lesson episodic, fact/preference semantic, relationship_event affect | user | Lesson is not in the issue; episodic is safe |
| Grill | Ticket count, branch, ADR, merge | 1 ticket, `factory/SHIP-517-...`, new ADR, needs-human-review (no merge) | user | Approved defaults |
| Spec | Keep `check` and add `sanitize`? | Add `sanitize`, keep `check` | auto | Skills and old callers keep deny behaviour |
| Spec | Router has no caller yet; wire it? | Expose on `Agent`, no caller | auto | Extractor is R1.4 |
| Spec | Affect port shape | `record(user_id, text, *, session_id)` | auto | R1.5 will refine it |

## Review 1

Found (fresh reviewer; `make arch` and probes run, tests not rerun):
- Blocker: `redact_text` masks only the first token after `key:`/`key=`. `sanitize` trusts it, so `Authorization: Basic dXNlcjpwYXNz` becomes `[REDACTED] dXNlcjpwYXNz` and is stored. Verified by probe. Violates story 6.
- Should-fix: ADR 0029 misstates ADR 0011 (0011 is only fail-closed on checker error; secrets-deny lives in `SecretClassifier` and the ARCHITECTURE gate table). Reword: it does not supersede 0011.
- Should-fix: no test for multi-token secrets.
- Nits (no ticket): `trace_id` depends on request context (note in ADR); `profile_key` not validated; `type` kwarg shadows builtin; `__all__` order; double `guard.check` after `sanitize` (left, defence in depth).

Decided: blocker and should-fix go in ticket 02. Fix inside `sanitize` only (a Gate 3 local pass); the shared log redaction patterns stay unchanged, since new redaction rules are out of scope and log behaviour must not change. Spec itself is right.

Changed: ticket 02 opened.

| Phase | Question | Answer | By | Why |
|---|---|---|---|---|
| Review 1 | Partial-secret leak severity | Blocker | auto | Secret persists in permanent store |
| Review 1 | Where to fix | Gate-local pass in `sanitize`, not shared patterns | auto | Out of scope to change redaction rules; keeps logs unchanged |
| Review 1 | Double `guard.check` | Leave | auto | Defence in depth |

## Review 2

Found (fresh reviewer, ~35 probe inputs, `make check` and `make arch` pass):
- Blocker: compound key names leak (`client_secret=abc`, `access_token: abc`, `aws_secret_access_key = AKIA123`, `private_key: abc`, `passwd=`, `pwd:`) because `\b` does not split at `_`. Pre-existing in `redact_text`, but `sanitize` must cover it.
- Blocker: a value on the next line (`password:\nabc`, `Authorization:\nBasic abc`) or a multi-line quoted value leaks.
- Blocker (decision needed): well-known token shapes (`ghp_...`, `AKIA...`, `https://u:pass@host`) pass unchanged, so the ADR claim "the classifier still denies leftovers" is false.
- Should-fix: the sensitive-key list is duplicated from `observability/redaction.py`; reuse it.
- Should-fix: over-redaction eats the key name (`X-Api-Key: abc` becomes `X-[REDACTED]`) and breaks JSON. Accepted as fail-safe for prose; keep the key name when it is cheap.
- Nits: one-quote handling, `type` shadows builtin, double `guard.check`.

Decided: the issue lists new redaction rules as out of scope, so token shapes are not added; correct the ADR to say Gate 3 redacts values that follow a sensitive key and does not detect free-standing token shapes (follow-up, not this issue). Blockers 1 and 2 and the shared key list go in ticket 03.

Changed: ticket 03 opened.

| Phase | Question | Answer | By | Why |
|---|---|---|---|---|
| Review 2 | Add token shapes (`ghp_`, `AKIA`, URL creds)? | No; fix ADR wording, note follow-up | auto | "No new redaction rules" is out of scope in the issue |
| Review 2 | Compound key names | Redact (no leading `\b`) | auto | Story 6 |
| Review 2 | Value on next line | Redact through the next non-empty line when the value is empty | auto | Story 6 |
| Review 2 | Over-redaction of prose | Accept | auto | Fail-safe, costs text not secrets |

## Review 3

Found (fresh reviewer; `make check` 2087 passed, `make arch` kept):
- Blocker: ReDoS in `_SECRET_LINE` (`memory_write_gate.py:17`). `(?:[_-]\w+)*` is ambiguous because `\w` matches `_`. Input `"token" + "_a"*30 + " x"` hangs (N=25 takes 1.7s). Introduced by ticket 03.
- Blocker: CRLF leaks the next-line value (`"password:\r\nabc123"` becomes `"[REDACTED]\nabc123"`).
- Should-fix: list value after an empty key leaks later items (`password:\n- abc\n- def`); an unterminated multi-line quote redacts only the first line.
- Nits: full-width colon, plural keys (`tokens=`), prose such as `my password is hunter2` (all accepted scope); key name eaten and JSON broken (accepted in Review 2).

Decided: the loop has run 3 rounds and the next-line secret leak is a repeat blocker, so the factory stops here. No ticket 04. The PR is a draft, labelled needs-human-review, and these findings are unresolved.

Suggested fix for the human: replace `(?:[_-]\w+)*` with `[\w-]*` (non-overlapping), allow `\r` in the whitespace classes, redact to end of text on an unterminated quote, add a 100k-char timing test and CRLF tests.

| Phase | Question | Answer | By | Why |
|---|---|---|---|---|
| Review 3 | Continue the fix loop? | No, stop and open a draft PR | auto | Skill rule: stop after 3 rounds or the same blocker twice |
