# 05 Review round 1 fixes

Status: ready-for-agent
Label: review
Blocked by: none
Spec: ../spec.md (see "Review round 1")

1. Trim `ModelPurpose` to `loop` and `sub_agent`, type `ModelCallRecord.purpose` with it; update spec text, ADR 0023 and glossary so nothing claims summarizer/judge metering.
2. Document (ADR + a test) that closer/`consolidate` work emits no `run_metrics`.
3. Replace the private `object.__setattr__` poke in the priced-cost e2e test with composed wiring (settings with prices) or a helper.
4. Add tests: cancellation inside a run still emits exactly one `run_metrics`; a loop error does too.
5. In `run_scope`, make the `finally` logging unable to mask the original exception (compute summary before reset; guard the log call, warn on failure).
