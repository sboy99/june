# 02 Model metering and cost settings

Status: ready-for-agent
Blocked by: 01
Spec: ../spec.md

`MeteredChatModel` decorator in `llm/adapters/`; `llm_input_price_per_mtok` / `llm_output_price_per_mtok` Settings (validated); composition wraps the loop, summarizer, judge and sub-agent models with purpose labels. Only loop and sub-agent calls feed run tokens/cost. Tests: decorator latency + usage with fake timer/model; error path still records latency and re-raises; Settings validation; composition wiring.
