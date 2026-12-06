# 03: Review 2 fixes

Status: closed
Blocked by: none

Fix both should-fix findings in "Review 2" of `.scratch/gate-4-tone-policy/spec.md`:

1. Fence strip in `safety/adapters/tone_judge.py` and `runtime/adapters/model_reply_rewriter.py`: `re.sub(r"<\s*/?\s*untrusted_reply\b[^>]*>", "", text, flags=re.I)` in a loop until stable. Tests for case, whitespace, attribute and nested variants in both.
2. `safety/adapters/tone.py`: match `or else` as a closing threat with or without a comma or dash (`Do it or else.`, `Fix it—or else.`); match `shut up` after `said`, `quiet,` and `don't you ... shut up`; allow `and` between insult modifiers. Keep benign text (`pass a flag or else the default applies`, `shut up the noisy logs`) allowed. Add these phrasings to allowed-phrase tests and the red-team set.

Also add the nit comment in `_regenerate`. Done when: new tests pass, `make check` and `make arch` pass.
