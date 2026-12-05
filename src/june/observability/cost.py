"""Run cost from operator-set prices (USD per million tokens). Pure."""

from dataclasses import dataclass

from june.observability.metrics import TokenTotals

TOKENS_PER_MILLION = 1_000_000


@dataclass(frozen=True)
class Prices:
    """USD per million input and output tokens; `None` means the operator set no price."""

    input_per_mtok: float | None = None
    output_per_mtok: float | None = None


def compute_cost(
    usage: TokenTotals, input_price: float | None, output_price: float | None
) -> float | None:
    """Cost in USD, or `None` when either price is unset."""
    if input_price is None or output_price is None:
        return None
    return (
        usage.input_tokens * input_price + usage.output_tokens * output_price
    ) / TOKENS_PER_MILLION
