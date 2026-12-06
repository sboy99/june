"""Reciprocal Rank Fusion: merge several best-first rankings into one score per id."""

from collections.abc import Sequence

RRF_K = 60
# The most a hit can score: rank 1 in both lists.
MAX_RRF_SCORE = 2.0 / (RRF_K + 1)


def reciprocal_rank_fusion(
    rankings: Sequence[Sequence[str]], k: int = RRF_K
) -> list[tuple[str, float]]:
    """Score each id by the sum of `1 / (k + rank)` over the rankings that hold it.

    Ranks start at 1. The result is best first, ties broken by id.
    """
    scores: dict[str, float] = {}
    for ranking in rankings:
        for position, item_id in enumerate(ranking, start=1):
            scores[item_id] = scores.get(item_id, 0.0) + 1.0 / (k + position)
    return sorted(scores.items(), key=lambda pair: (-pair[1], pair[0]))
