# 03: Span per model call

Status: ready-for-agent
Blocked by: 01

Wrap each ChatModel call in the agent loop (including retries as one span per attempt) in a `model.call` span with prompt size/hash only.

Done when: tests cover it and `make check` passes.
