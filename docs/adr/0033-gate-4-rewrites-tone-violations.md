# ADR 0033: Gate 4 rewrites tone violations instead of denying them

- Status: accepted

## Context
ADR 0032 puts mood and rapport in the prompt, so replies can sound irritated. Irritation must not turn into harm: insults, threats, guilt-tripping, manipulation, refusing to help out of mood, or a deliberately worse answer. ADR 0011 says a denial at Gate 4 would drop a finished turn.

## Decision
- Detection is rules plus a model judge. `ToneClassifier` (regex, no I/O) denies obvious insults and threats. `ModelToneJudge` asks the main chat model, with a 5 second timeout, about the other categories and whether the irritation is above the Tone cap. The reply goes inside an untrusted-data wrapper and the answer has a fixed format (`OK` or `BLOCK <category>`); anything else is a checker failure.
- The judge is consulted on every reply the rules allow, not only at medium risk, so tone has its own step (`check_tone`) beside `decide`. A checker failure fails open, as ADR 0011 says for Gate 4.
- `EndLoopGate.check` is unchanged (redact, length; raises `SafetyDenied`). `check_tone` returns the category or nothing and never raises.
- `ChatService` recovers a blocked reply: one rewrite (`ReplyRewriter`, which sees only the reply, the category and the cap), then one regeneration of the turn with the neutral Persona state (skipped when the first run called any tool, so side effects never repeat), then a fixed neutral reply. A rewrite or regeneration must pass redaction, length and tone again. The turn never ends in an error because of tone.
- Every step (blocked, rewritten, regenerated, fallback) is logged as an `end_loop` Gate decision whose reason names the category; no reply text, only the ADR 0023 digest.
- `JUNE_TONE_MAX_INTENSITY` (`none`, `mild`, `firm`; default `firm`) sets the cap. `JUNE_EMOTIONS_ENABLED=false` makes the Persona state the neutral block (baseline core, no events, affect store not read) and the cap `none`. Unknown values fail at startup.
- With the offline `mock` provider the judge is off (the mock cannot answer in the fixed format) and rewrites use their own mock, so scripted main-model steps are not consumed.

## Consequences
One extra model call per reply (judge), plus up to two on a violation. Regeneration reruns the agent loop, so it is skipped after any tool call and the turn goes to the fixed fallback. A broken judge lets subtle violations through; the rules still catch obvious ones.

## Alternatives considered
Denying the reply (drops the turn, against ADR 0011); judging only medium-risk replies (tone has no risk level); failing closed (a judge outage would block every reply).
