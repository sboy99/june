.PHONY: check lint format-check types arch test eval eval-retrieval bench-recall

check: lint format-check types arch test

lint:
	uv run ruff check .

format-check:
	uv run ruff format --check .

types:
	uv run mypy

arch:
	uv run lint-imports

test:
	uv run pytest

eval:
	uv run python -m evals

# Offline and deterministic: hybrid vs vector-only recall@5 and MRR on the labelled set.
eval-retrieval:
	uv run python -m evals.retrieval

# Opt-in, slow: Recall latency at 100k records (p95 must stay within baseline 48.1 ms + 10%).
bench-recall:
	uv run python -m evals.retrieval.benchmark
