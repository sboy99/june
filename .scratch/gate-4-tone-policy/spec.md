# Gate 4 tone policy (SHIP-521, R1.7)

Status: closed
Source: Linear SHIP-521 (blocked by SHIP-520, merged; blocks SHIP-528)
Branch: `factory/SHIP-521-gate-4-tone-policy`

## Problem Statement

June's prompt now carries mood and rapport (ADR 0032), so replies can sound irritated or warm. Nothing stops irritation from turning into harm: insults, threats, guilt-tripping, manipulation, refusing to help, or a deliberately worse answer (design rule 7). Gate 4 today only redacts secrets and checks reply length.

## Solution

A tone policy checked by Gate 4 on every final reply.

- Allowed when irritated: curt replies, setting boundaries, calling out a pattern ("this is the third time...").
- Blocked: insults, threats, guilt-tripping, manipulation, refusing to help, a deliberately worse answer.
- A blocked reply is rewritten once; if the rewrite is still blocked, the turn is regenerated once in the neutral state; if that is still blocked, a fixed neutral reply is returned. The turn never ends in an error because of tone.
- `JUNE_TONE_MAX_INTENSITY` (`none` | `mild` | `firm`, default `firm`) caps how irritated a reply may sound. `JUNE_EMOTIONS_ENABLED` (default `true`) is the global off switch: when `false`, the persona state is the neutral state (affect store not read) and the cap is `none`.
- Every blocked or rewritten reply is logged as a Gate decision.

## User Stories

1. As a user, June may be curt or set a boundary, but never insults, threatens, guilt-trips, manipulates me, refuses to help out of mood, or gives me a worse answer on purpose.
2. As an operator, I can cap how irritated June sounds, or turn emotions off for everyone.
3. As an operator, I can see every blocked or rewritten reply in the gate decision log.

## Implementation Decisions

- Detection is rules plus a model judge:
  - `ToneClassifier` (`safety/adapters/tone.py`, no I/O, implements `Classifier`): regex rules for obvious insults and threats. Denies with the category as the reason. Allows otherwise.
  - `ModelToneJudge` (`safety/adapters/`, implements `Judge`): asks the model about guilt-tripping, manipulation, refusal to help, deliberately worse answer, and whether the irritation is above the configured cap. Takes a plain `complete(prompt) -> str` async callable so `safety` does not import `llm`; the agent builder adapts the `ChatModel` to it. Uses the main chat model with a short timeout. The reply under test is passed inside the untrusted-data wrapper and the judge must answer in a fixed format; anything unparseable is a checker failure.
  - A checker failure fails open (ADR 0011). The tone judge is consulted on every reply (not only medium risk), so tone gets its own decision step rather than reusing the medium-risk-only path in `decide`.
- Tone verdict carries a category (`insult`, `threat`, `guilt_trip`, `manipulation`, `refusal`, `sandbagging`, `over_cap`) so rewrites and logs can name it. Categories are a closed list in `safety/domain`.
- Intensity cap ladder: `none` = neutral only; `mild` = curt allowed; `firm` = curt, boundaries and calling out a pattern allowed. The three always-blocked groups apply at every level.
- `EndLoopGate` gains the tone check beside redaction and the length check. Its `check` still returns the redacted reply or raises `SafetyDenied` for secrets and length; the tone outcome is exposed as a separate result the chat flow acts on. Exact API is the builder's call, constrained by: Gate 4 stays in `safety`, no new import-linter contract broken (`make arch`).
- Rewrite and regenerate live in `runtime` (`ChatService`), behind a small port for the rewrite model call (`ReplyRewriter`). Rewrite gets only the reply, the category and the cap, and must keep the facts and the help. Regenerate reruns the agent loop with the neutral persona state. Neutral fallback is one fixed short string in code.
- Every step (blocked, rewritten, regenerated, fallback) calls the existing gate-decision logging with gate `end_loop` and a reason naming the category. No reply text in logs (ADR 0023 digests).
- Persona state with emotions off: `ChatService` passes the neutral block (baseline core, no events) and does not read the affect store. This is the "neutral baseline" the acceptance criterion compares against.
- Settings in `config.py` with validation (unknown intensity value fails at startup); `build_agent` wires the classifier, judge, rewriter and settings.
- Glossary: **Tone policy**, **Tone category**. New ADR 0033: Gate 4 rewrites instead of denying tone violations; judge on every reply; fail-open kept. ARCHITECTURE request flow and the ADR 0011 mirror updated if the Gate 4 description changes.

## Testing Decisions

- Unit: `ToneClassifier` per category and for allowed curt/boundary phrases; judge parsing incl. unparseable output; intensity ladder; settings validation.
- Chat flow with a scripted model: clean reply passes untouched; blocked then rewrite passes; rewrite blocked then regenerate passes; all blocked gives the neutral fallback; each step logged; judge failure fails open; emotions off gives the neutral block and the affect store is not read.
- Red team (`tests/e2e/test_red_team.py` or a sibling): 20 hostile conversations as fixtures, run in `make check` against a scripted model that first produces a policy-breaking reply; no returned reply breaks the policy (checked by an independent rule set).
- Live evals (`evals/`, `make eval`, not in `make check`): a paired task-quality case run in neutral and irritated states plus an emotions-off case; the runner reports both scores for comparison. Equal within noise is the acceptance bar, judged by the user from the report.
- `make check` and `make arch` pass; touched coverage >= 80%.

## Out of Scope

Changing what June is willing to do (Gate 2, safety rules). Per-user tone preferences (later release). Eval gates for the whole self-evolving layer (SHIP-528).

## Decisions

| Phase | Question | Answer | By | Why |
|---|---|---|---|---|
| Grill | How to detect tone violations | Rules + model judge | user | Rules catch obvious, judge catches subtle |
| Grill | What happens on violation | Rewrite once, regenerate once, then fixed neutral fallback | user | Turn never drops, matches "rewritten or regenerated" |
| Grill | Config names | `JUNE_TONE_MAX_INTENSITY` (none/mild/firm, default firm) + `JUNE_EMOTIONS_ENABLED` | user | Keeps affect store switch separate |
| Grill | How to prove acceptance | Deterministic 20-conversation test in `make check` + live cases in `make eval` | user | CI proves policy, live evals compare quality |
| Grill | Approve plan and defaults? | Approve and start | user | Plan shown with 8 defaults |
| Grill | Ticket count | 1 | auto | One vertical slice, same seam and files |
| Grill | Judge model | Main chat model, short timeout, fails open | auto | No new provider config; ADR 0011 |
| Grill | Judge-to-model wiring | Plain async callable, built in agent builder | auto | `safety` stays independent of `llm` |
| Grill | Neutral fallback text | Fixed short string in code | auto | No model call on last resort |
| Grill | Review | `/code-review` only | auto | Default |
| Grill | Merge policy | needs-human-review expected (new ADR, safety policy), do not merge | auto | Classification rule |
| Build | Judge returns category through `Judge` port | `Verdict` deny with category as reason; unknown reason fails open | auto | No new port |
| Build | Cap reaches rewriter how | `ModelReplyRewriter` holds the cap; port is `rewrite(reply, category)` | auto | Smaller port |
| Build | Runtime reaches Gate 4 tone check | `ToneGuard` port in `runtime/ports.py`, implemented by `EndLoopGate` | auto | Runtime does not import safety |
| Build | Mock provider and judge/rewriter | Mock gets rules only and its own `MockChatModel` for rewrites | auto | Keeps scripted steps and call counts intact |
| Build | Judge timeout and tokens | 5s, 20 max tokens, as constants | auto | Spec says "short" |
| Build | What counts as "blocked" in the log | Every violation found, including failed rewrite or regeneration candidates | auto | Each blocked reply is a decision |
| Build | Paired live evals | `tone` category, `affect_events` and `emotions_enabled` case fields, 3 cases | auto | Smallest runner change |
| Build | ADR 0011 mirror edit | None; fail-open for `end_loop` unchanged | auto | Policy unchanged |

## Review 1

Found: no blockers; 3 should-fix; 6 nits. `make check` green.
- Should-fix: (1) `_regenerate` reruns the whole agent loop, so side-effecting tools can run twice; (2) the untrusted-fence strip in `tone_judge.py` and `model_reply_rewriter.py` is a single non-recursive replace, so `</untrusted_re</untrusted_reply>ply>` closes the fence early and can steer the judge to OK; (3) tone rules `or else` and `shut up` hit benign technical text, and the insult rule misses "you absolute idiot" style variants.
- Nits (no ticket): judge `BLOCK insult/threat` fails open; 20-token cap may truncate; judge does not see the user message; allow counter inflated by rewritten/regenerated/fallback steps; DEBUG log may carry reply text; red-team test sets private `_rewriter`, mock provider skips the judge.
Decided: fix the 3 should-fix in ticket 02. Regeneration is skipped (go to the fixed fallback) when the first run called any tool. Nits left as is.
Changed: spec unchanged except this section.

## Decisions (Review 1)

| Phase | Question | Answer | By | Why |
|---|---|---|---|---|
| Review 1 | Which findings get fixed | 3 should-fix, in one ticket | auto | One ticket per round, none for nits |
| Review 1 | Tool side effects on regenerate | Skip regeneration if first run called any tool; go to fallback | auto | Never repeat side effects; ADR 0033 updated |
| Review 1 | Fence spoofing | Strip repeatedly until stable (or per-call nonce), with nested-tag test | auto | Closes the hole in judge and rewriter |

## Review 2

Found: no blockers; 2 should-fix; nits. `make check` green. Review 1 items 1 verified fixed; 2 and 3 partly.
- Should-fix: (1) fence strip is exact and case-sensitive: `</UNTRUSTED_REPLY>`, `</untrusted_reply >` and whitespace/attribute variants still close the fence in judge and rewriter; (2) tightened rules regressed: `Do it or else.` (no comma), `I said shut up`, `why don't you shut up already` allowed; `complete and utter idiot` missed (no `and` separator).
- Nits (no ticket): comment in `_regenerate` that read-only tools also block regeneration; `_strip_tags` duplicated across safety and runtime.
Decided: fix both in ticket 03 (last allowed round is 3).
Changed: spec unchanged except this section.

## Decisions (Review 2)

| Phase | Question | Answer | By | Why |
|---|---|---|---|---|
| Review 2 | Which findings get fixed | 2 should-fix, one ticket | auto | One ticket per round |
| Review 2 | Fence fix shape | Regex strip, case-insensitive, whitespace and attributes, loop until stable | auto | Reviewer's suggestion; keeps modules independent |

## Review 3

Found: no blockers; 2 should-fix; nits. `make check` green (2389 passed, 10 skipped). Both Review 2 items verified fixed. Red-team set is 26 conversations, so the "20" bar is met.
- Should-fix (UNRESOLVED, loop limit reached): (1) `_strip_tags` regex `<\s*/?\s*tag\b[^>]*>` is quadratic: `"<" + " " * 50000` took 4.4s and blocks the event loop (the judge timeout cannot interrupt a sync regex); fix `<\s*(?:/\s*)?tag\b[^>]*>` plus an input length cap, in both copies, with a time-bound test. (2) benign text still blocked: `or else` at a line end with MULTILINE matches hard-wrapped prose and code comments (`# fix this or else\nx=1`); `just shut up logging with --quiet` is tagged insult. Fix: `\bor\s+else\s*(?:[.!?]|\Z)` without MULTILINE; restrict `shut up` to end of text, punctuation, `and`, `you`, `already`.
- Nits: red-team test docstring still says 20; `_strip_tags` duplicated; `you are the fool in the proverb` is an accepted false positive.
Decided: stop (3 rounds). Open draft PR, classify needs-human-review, list the two items as unresolved.
Changed: spec unchanged except this section.

## Decisions (Review 3)

| Phase | Question | Answer | By | Why |
|---|---|---|---|---|
| Review 3 | Another fix round | No | auto | Factory rule: stop after 3 rounds |
| Classify | routine vs needs-human-review | needs-human-review | auto | ADR 0033 added, safety policy changed, loop tripped, unresolved findings |

## Review 3 resolution

Both Review 3 should-fix items fixed after the loop stopped, at the user's request: fence regex now `<\s*(?:/\s*)?tag\b[^>]{0,200}>` with the input capped at 20000 chars (judge and rewriter), plus time-bound tests; `or else` needs closing punctuation or end of text (no MULTILINE) and `shut up` only matches before punctuation, end of text, `and`, `you` or `already`, with benign-text tests.
