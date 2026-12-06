"""The hybrid recall eval: deterministic, and hybrid is at least as good as vector-only."""

import asyncio

import pytest

from evals.retrieval.dataset import build_recall_set
from evals.retrieval.runner import Score, run_comparison, score

pytestmark = pytest.mark.unit


def test_recall_set_is_labelled_and_sized():
    data = build_recall_set()
    ids = {record.id for record in data.records}

    assert 50 <= len(data.queries) <= 100
    assert all(query.gold_id in ids for query in data.queries)
    assert len(ids) == len(data.records)
    assert {q.category for q in data.queries} == {"id", "name", "tool", "error", "paraphrase"}


def test_score_computes_recall_at_5_and_mrr():
    data = build_recall_set()
    queries = list(data.queries[:2])
    rankings = {
        queries[0].text: [queries[0].gold_id],
        queries[1].text: ["x", "y", queries[1].gold_id],
    }

    assert score(queries, rankings) == Score(1.0, pytest.approx((1 + 1 / 3) / 2), 2)


def test_hybrid_is_at_least_as_good_overall_and_clearly_better_on_exact_queries():
    results = asyncio.run(run_comparison())
    hybrid, vector_only = results["hybrid"], results["vector-only"]

    assert hybrid.overall.recall_at_5 >= vector_only.overall.recall_at_5
    assert hybrid.overall.mrr >= vector_only.overall.mrr
    assert hybrid.exact.recall_at_5 > vector_only.exact.recall_at_5 + 0.2
    assert hybrid.exact.mrr > vector_only.exact.mrr + 0.2


def test_eval_is_deterministic():
    assert asyncio.run(run_comparison()) == asyncio.run(run_comparison())
