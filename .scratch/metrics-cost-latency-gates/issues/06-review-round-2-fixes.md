# 06 Review round 2 fixes

Status: ready-for-agent
Label: review
Blocked by: none
Spec: ../spec.md (see "Review round 2")

1. Reword ADR 0023 consequences: records made outside a chat turn (Session closer, `consolidate`) are dropped by the no-op recorder.
2. In `tests/e2e/test_chat_on_mock_llm.py`, replace `object.__setattr__(app.agent_loop, "_model", ...)` in the cancel and error tests with composed wiring (e.g. monkeypatch `june.composition.build_chat_model` as the priced-cost test does).
3. Replace `app.session_closer._every_n = 1` with a Settings value or public constructor argument.
4. Type `ToolCallRecord.outcome` with `ToolOutcome`; revert the unrelated `model_config` reformat in `src/june/config.py`; add one doc line (ADR or glossary) that `delegate` latency includes nested Sub-agent time, so tool latencies overlap.
